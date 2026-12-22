// Installs the packages, as npm would publish them, in a real Next.js app, and logs in to it.
// Usage: npm run build && npm run test:e2e [15|16]
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { startIdentityProvider } from "./identity-provider.mjs";

const SESSION_MAX_AGE = 10;

const run = promisify(execFile);
const nextBin = join("node_modules", "next", "dist", "bin", "next");

async function install(version) {
  const app = mkdtempSync(join(tmpdir(), `nica-e2e-next-${version}-`));
  cpSync(new URL("./next", import.meta.url), app, { recursive: true });
  writeFileSync(join(app, "package.json"), JSON.stringify({ private: true }));

  if (version === "15") {
    const source = readFileSync(join(app, "proxy.ts"), "utf8");
    writeFileSync(join(app, "proxy.ts"), source.replace("function proxy", "function middleware"));
    renameSync(join(app, "proxy.ts"), join(app, "middleware.ts"));
  }

  await run("npm", ["pack", "--workspaces", "--pack-destination", app]);
  const tarballs = readdirSync(app).filter((file) => file.endsWith(".tgz"));
  const dependencies = [`next@${version}`, "react@19", "react-dom@19", "typescript@5", "@types/node@22", "@types/react@19", "@types/react-dom@19"];
  const flags = ["--no-audit", "--no-fund", "--prefer-offline"];
  await run("npm", ["install", ...flags, ...dependencies, ...tarballs.map((file) => `./${file}`)], { cwd: app });
  return app;
}

const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** An HTTP client that keeps cookies and does not follow redirects. */
function createBrowser(baseUrl) {
  const cookies = new Map();
  const go = async (url, init = {}) => {
    const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await fetch(new URL(url, baseUrl), { redirect: "manual", ...init, headers: { cookie, ...init.headers } });
    for (const header of response.headers.getSetCookie()) {
      const [, name, value] = header.match(/^([^=]+)=([^;]*)/);
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    return response;
  };
  return { cookies, go };
}

async function testApp(app, mode) {
  const port = await freePort();
  const baseUrl = `http://localhost:${port}`;
  const idp = await startIdentityProvider();
  const server = spawn(process.execPath, [nextBin, mode, "-p", String(port)], {
    cwd: app,
    env: { ...process.env, APP_URL: baseUrl, IDP_URL: idp.issuer, AUTH_SECRET: "x".repeat(32), SESSION_MAX_AGE: String(SESSION_MAX_AGE) },
  });
  let output = "";
  server.stdout.on("data", (data) => (output += data));
  server.stderr.on("data", (data) => (output += data));

  const { cookies, go } = createBrowser(baseUrl);
  const location = (response) => {
    const { pathname, search } = new URL(response.headers.get("location"), baseUrl);
    return pathname + search;
  };
  const login = async () => {
    const start = await go("/api/auth/login/idp?returnTo=/dashboard");
    const authorization = await go(start.headers.get("location"));
    const callback = authorization.headers.get("location");
    return { callback, response: await go(callback) };
  };

  try {
    for (let attempt = 0; !(await fetch(baseUrl).catch(() => null)); attempt++) {
      assert(attempt < 150, "Next.js did not start");
      await sleep(200);
    }
    // In development, compiles the pages before the session starts to expire.
    for (const path of ["/", "/login", "/dashboard", "/api/auth/session"]) await go(path);

    assert.equal(location(await go("/dashboard")), "/login");
    assert.match(await (await go("/")).text(), /Log in/);

    const { callback, response } = await login();
    assert.equal(location(response), "/dashboard", output);
    assert.deepEqual([...cookies.keys()], ["nica_session"]);
    assert.match(await (await go("/dashboard")).text(), /Welcome Ada/);

    const home = await (await go("/")).text();
    assert.match(home, /Log out Ada/);
    assert(!home.includes("private-"), "The browser received more than the client session");
    assert.deepEqual(await (await go("/api/auth/session")).json(), { name: "Ada" });

    assert.equal(location(await go(callback)), "/login?error=login_expired", "A callback must work only once");

    if (mode === "start") {
      const before = cookies.get("nica_session");
      await sleep((SESSION_MAX_AGE / 2 + 1) * 1000);
      await go("/dashboard");
      assert.notEqual(cookies.get("nica_session"), before, "The proxy did not renew the session");
    }

    const link = await go("/api/auth/link/idp?returnTo=/dashboard?linked", { method: "POST" });
    const linkCallback = (await go(link.headers.get("location"))).headers.get("location");
    assert.equal(location(await go(linkCallback)), "/dashboard?linked");

    assert.equal((await (await go("/api/rename", { method: "POST", body: "Grace" })).json()).name, "Grace");
    assert.match(await (await go("/dashboard")).text(), /Welcome Grace/);

    assert.equal((await go("/api/auth/logout", { method: "POST", headers: { origin: "https://evil.test" } })).status, 403);
    assert.equal(location(await go("/api/auth/logout", { method: "POST" })), "/");
    assert.equal(cookies.size, 0);

    await login();
    assert.equal(await (await go("/api/rename", { method: "POST", body: "Blocked" })).json(), null, "validateSession was ignored");
    assert.equal(location(await go("/dashboard")), "/login");
  } catch (error) {
    console.error(output);
    throw error;
  } finally {
    server.kill();
    await once(server, "exit");
    idp.close();
  }
}

async function test(version) {
  const app = await install(version);
  try {
    // Without environment variables, as in a Docker build: secrets must be needed only at run time.
    await run(process.execPath, [nextBin, "build"], { cwd: app, env: { ...process.env, NODE_ENV: "production" } }).catch((error) => {
      throw new Error(`Build failed\n${error.stdout}\n${error.stderr}`);
    });
    console.log(`ok   Next.js ${version}: build`);
    for (const mode of ["start", "dev"]) {
      await testApp(app, mode);
      console.log(`ok   Next.js ${version}: ${mode}`);
    }
  } finally {
    // Retries, because the child processes of Next.js can still be writing.
    rmSync(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

const versions = process.argv.length > 2 ? process.argv.slice(2) : ["15", "16"];
const results = await Promise.allSettled(versions.map(test));
for (const [index, { reason }] of results.entries()) {
  if (reason) console.error(`FAIL Next.js ${versions[index]}:`, reason);
}
process.exit(results.some(({ status }) => status === "rejected") ? 1 : 0);
