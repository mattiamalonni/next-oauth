// A minimal OpenID Connect provider that logs everyone in as Ada, but validates requests as strictly as a real one.
import { createHash } from "node:crypto";
import { createServer } from "node:http";

export async function startIdentityProvider() {
  const logins = new Map();

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const json = (body, status = 200) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));

    if (url.pathname === "/.well-known/openid-configuration") {
      return json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        userinfo_endpoint: `${issuer}/userinfo`,
      });
    }

    if (url.pathname === "/authorize") {
      const { redirect_uri: redirectUri, state, code_challenge: challenge } = Object.fromEntries(url.searchParams);
      const code = crypto.randomUUID();
      logins.set(code, { redirectUri, challenge });
      return res.writeHead(302, { Location: `${redirectUri}?${new URLSearchParams({ code, state })}` }).end();
    }

    if (url.pathname === "/token") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const params = new URLSearchParams(body);
      const login = logins.get(params.get("code"));
      logins.delete(params.get("code"));

      const challenge = createHash("sha256").update(params.get("code_verifier")).digest("base64url");
      const isValid =
        req.headers.authorization === `Basic ${btoa("id:secret")}` &&
        login?.redirectUri === params.get("redirect_uri") &&
        login.challenge === challenge;
      return isValid ? json({ access_token: "token" }) : json({ error: "invalid_grant" }, 400);
    }

    if (url.pathname === "/userinfo" && req.headers.authorization === "Bearer token") return json({ sub: "1", name: "Ada" });
    return json({ error: "not_found" }, 404);
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const issuer = `http://localhost:${server.address().port}`;
  return { issuer, close: () => server.close() };
}
