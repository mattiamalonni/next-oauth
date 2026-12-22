import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { createNica, NicaError, type NicaConfig, oauth2, serializeCookie } from "../src/index.js";
import { json, mockFetch, sentBody } from "./helpers.js";

type Data = { userId: string; token?: string };

const provider = oauth2({
  clientId: "id",
  clientSecret: "secret",
  authorizationUrl: "https://idp.test/authorize",
  tokenUrl: "https://idp.test/token",
  getProfile: async () => ({ id: "42", raw: {} }),
});
const secret = "x".repeat(32);

const create = (config: Partial<NicaConfig<Data, { userId: string }>> = {}) =>
  createNica({
    baseUrl: "https://app.test",
    secret,
    providers: { idp: provider, "other idp": provider },
    onLogin: ({ profile }): Data | null => ({ userId: profile.id, token: "private" }),
    clientSession: ({ userId }) => ({ userId }),
    onError: () => {},
    ...config,
  });

type Auth = ReturnType<typeof create>;

/** A browser: keeps cookies, does not follow redirects. */
function browse(auth: Auth, origin = "https://app.test") {
  const jar = new Map<string, string>();
  const go = async (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await auth.handler(new Request(new URL(path, origin), { ...init, headers: { cookie, ...init.headers } }));
    for (const header of response.headers.getSetCookie()) {
      const [, name, value] = header.match(/^([^=]+)=([^;]*)/)!;
      if (value) jar.set(name!, value);
      else jar.delete(name!);
    }
    return response;
  };
  /** Starts a login and returns the URL to which the provider would send the user back. */
  const start = async (path = "/api/auth/login/idp", result: Record<string, string> = { code: "c" }) => {
    const { searchParams } = new URL((await go(path)).headers.get("location")!);
    return `${searchParams.get("redirect_uri")}?${new URLSearchParams({ state: searchParams.get("state")!, ...result })}`;
  };
  const session = () => auth.getSession({ headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") } });
  return { jar, go, start, session };
}

beforeEach(() => {
  mockFetch({ "https://idp.test/token": { access_token: "at" } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("configuration", () => {
  it.each([undefined, "", "app.test", "/", "ftp://app.test"])("rejects the baseUrl %j", (baseUrl) => {
    expect(() => create({ baseUrl })).toThrow(expect.objectContaining({ code: "invalid_config" }));
  });

  it.each([undefined, "", "short", [], [secret, "short"]].map((value) => [value]))("rejects the secret %j", (value) => {
    expect(() => create({ secret: value as string })).toThrow(expect.objectContaining({ code: "invalid_config" }));
  });

  it("infers types from the configuration", () => {
    const auth = createNica({
      baseUrl: "https://app.test",
      secret,
      providers: { idp: provider },
      onLogin: async ({ provider: name, profile }) => {
        expectTypeOf(name).toEqualTypeOf<"idp">();
        return Math.random() > 2 ? null : { userId: profile.id };
      },
      onLink: ({ provider: name }, session) => {
        expectTypeOf(name).toEqualTypeOf<"idp">();
        expectTypeOf(session.userId).toEqualTypeOf<string>();
        return true;
      },
      validateSession: (session) => session.userId !== "" && session.iat > 0,
      clientSession: (session) => ({ id: session.userId, expires: session.exp }),
    });
    expectTypeOf(auth.getSession).returns.resolves.toEqualTypeOf<({ userId: string } & { iat: number; exp: number }) | null>();
    expectTypeOf(auth.getClientSession).returns.resolves.toEqualTypeOf<{ id: string; expires: number } | null>();
  });
});

describe("login", () => {
  it("logs the user in", async () => {
    const onLogin = vi.fn(() => ({ userId: "1" }));
    const browser = browse(create({ onLogin }));

    const response = await browser.go("/api/auth/login/idp");
    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const url = new URL(response.headers.get("location")!);
    expect(url.origin).toBe("https://idp.test");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.test/api/auth/callback/idp");
    expect(response.headers.get("set-cookie")).toMatch(/^__Host-nica_login_[\w-]{8}=[\w-]+; Path=\/; Max-Age=600; SameSite=Lax; HttpOnly; Secure$/);

    const fetch = mockFetch({ "https://idp.test/token": { access_token: "at" } });
    const callback = await browser.go(`/api/auth/callback/idp?state=${url.searchParams.get("state")}&code=c`);
    expect(callback.status).toBe(303);
    expect(callback.headers.get("location")).toBe("https://app.test/");
    expect([...browser.jar.keys()]).toEqual(["__Host-nica_session"]);
    expect(await browser.session()).toEqual({ userId: "1", iat: expect.any(Number), exp: expect.any(Number) });

    const challenge = createHash("sha256").update(sentBody(fetch, 0).code_verifier!).digest("base64url");
    expect(challenge).toBe(url.searchParams.get("code_challenge"));
    expect(onLogin).toHaveBeenCalledWith(
      { provider: "idp", profile: expect.objectContaining({ id: "42" }), tokens: expect.objectContaining({ accessToken: "at" }) },
      expect.any(Request),
    );
  });

  it("supports a base path in the URL and provider names that need encoding", async () => {
    const browser = browse(create({ baseUrl: "https://app.test/shop/", basePath: "auth/" }));
    const url = await browser.start("/shop/auth/login/other%20idp");
    expect(url).toMatch(/^https:\/\/app\.test\/shop\/auth\/callback\/other%20idp\?/);
    await browser.go(url);
    expect(await browser.session()).toMatchObject({ userId: "42" });
  });

  it("works behind a proxy, ignoring the host of the request", async () => {
    const browser = browse(create(), "http://localhost:3000");
    const url = new URL(await browser.start());
    expect(url.origin).toBe("https://app.test");
    expect((await browser.go(url.pathname + url.search)).headers.get("location")).toBe("https://app.test/");
  });

  it.each([
    ["/dashboard?tab=1#top", "https://app.test/dashboard?tab=1#top"],
    ["https://app.test/dashboard", "https://app.test/dashboard"],
    ["https://evil.test/", "https://app.test/home"],
    ["//evil.test", "https://app.test/home"],
    ["/\\evil.test", "https://app.test/home"],
    ["https://app.test@evil.test", "https://app.test/home"],
    ["javascript:alert(1)", "https://app.test/home"],
    ["http://[", "https://app.test/home"],
    [`/${"x".repeat(4000)}`, "https://app.test/home"],
    ["", "https://app.test/home"],
  ])("with returnTo %j, redirects to %s", async (returnTo, expected) => {
    const browser = browse(create({ afterLogin: "/home" }));
    const url = await browser.start(`/api/auth/login/idp?returnTo=${encodeURIComponent(returnTo)}`);
    expect((await browser.go(url)).headers.get("location")).toBe(expected);
  });
});

describe("logins in several tabs", () => {
  it("can be completed in any order", async () => {
    const browser = browse(create());
    const first = await browser.start("/api/auth/login/idp?returnTo=/first");
    const second = await browser.start("/api/auth/login/idp?returnTo=/second");
    expect((await browser.go(first)).headers.get("location")).toBe("https://app.test/first");
    expect((await browser.go(second)).headers.get("location")).toBe("https://app.test/second");
    expect([...browser.jar.keys()]).toEqual(["__Host-nica_session"]);
  });

  it("do not pile up: the oldest are forgotten", async () => {
    const browser = browse(create({ errorPage: "/login" }));
    const urls: string[] = [];
    for (let i = 0; i < 8; i++) urls.push(await browser.start());
    expect(browser.jar.size).toBe(5);
    expect((await browser.go(urls[2]!)).headers.get("location")).toBe("https://app.test/login?error=login_expired");
    expect((await browser.go(urls[3]!)).headers.get("location")).toBe("https://app.test/");
  });
});

describe("linking an account", () => {
  const setup = async (config: Partial<NicaConfig<Data, { userId: string }>> = {}) => {
    const onLink = vi.fn<NonNullable<NicaConfig<Data>["onLink"]>>(() => true);
    const onLogin = vi.fn((): Data => ({ userId: "1" }));
    const browser = browse(create({ onLink, onLogin, errorPage: "/login", ...config }));
    await browser.go(await browser.start());
    onLogin.mockClear();
    const startLink = async () => {
      const response = await browser.go("/api/auth/link/other%20idp?returnTo=/settings", { method: "POST" });
      const { searchParams } = new URL(response.headers.get("location")!);
      return `${searchParams.get("redirect_uri")}?${new URLSearchParams({ state: searchParams.get("state")!, code: "c" })}`;
    };
    return { ...browser, startLink, onLink, onLogin };
  };

  it("calls onLink instead of onLogin, and does not change the session", async () => {
    const { go, session, startLink, onLink, onLogin } = await setup();
    const before = await session();
    const response = await go(await startLink());

    expect(response.headers.get("location")).toBe("https://app.test/settings");
    expect(onLink).toHaveBeenCalledExactlyOnceWith(
      { provider: "other idp", profile: expect.objectContaining({ id: "42" }), tokens: expect.anything() },
      before,
      expect.any(Request),
    );
    expect(onLogin).not.toHaveBeenCalled();
    expect(await session()).toEqual(before);
  });

  it("never happens with a normal login, even with an active session", async () => {
    const { go, start, onLink, onLogin } = await setup();
    await go(await start());
    expect(onLogin).toHaveBeenCalledOnce();
    expect(onLink).not.toHaveBeenCalled();
  });

  it("goes back to the page of the user when onLink refuses the account", async () => {
    const { go, startLink } = await setup({ onLink: () => false });
    expect((await go(await startLink())).headers.get("location")).toBe("https://app.test/settings?error=link_rejected");
  });

  it("requires a session", async () => {
    const { go, jar } = await setup();
    jar.clear();
    const response = await go("/api/auth/link/idp?returnTo=/settings", { method: "POST" });
    expect(response.headers.get("location")).toBe("https://app.test/login?error=login_required");
  });

  it.each([
    ["logs out", (): Data | null => null],
    ["is replaced by another user", (): Data | null => ({ userId: "2" })],
  ])("fails if in the meantime the user %s", async (_, next) => {
    const { go, jar, start, startLink, onLink, onLogin } = await setup();
    const callback = await startLink();
    jar.delete("__Host-nica_session");
    const data = next();
    if (data) {
      onLogin.mockReturnValue(data);
      await go(await start());
    }
    expect((await go(callback)).headers.get("location")).toBe("https://app.test/login?error=login_required");
    expect(onLink).not.toHaveBeenCalled();
  });

  it("survives a renewal of the session", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { go, startLink, onLink } = await setup({ session: { maxAge: 100 } });
    vi.advanceTimersByTime(60_000);
    const callback = await startLink();
    expect((await go("/api/auth/session")).headers.getSetCookie()).toHaveLength(1);
    await go(callback);
    expect(onLink).toHaveBeenCalledOnce();
  });

  it("cannot be started by other sites, or with a GET", async () => {
    const { go } = await setup();
    expect((await go("/api/auth/link/idp", { method: "POST", headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await go("/api/auth/link/idp")).status).toBe(404);
  });

  it("does not exist without onLink, nor for unknown providers", async () => {
    expect((await (await setup({ onLink: undefined })).go("/api/auth/link/idp", { method: "POST" })).status).toBe(404);
    expect((await (await setup()).go("/api/auth/link/unknown", { method: "POST" })).status).toBe(404);
  });
});

describe("validateSession", () => {
  it("rejects a session everywhere", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const blocked = new Set<string>();
    const validateSession = vi.fn(async ({ userId }: { userId: string }) => !blocked.has(userId));
    const auth = create({ validateSession, onLink: () => true, session: { maxAge: 100 }, errorPage: "/login" });
    const browser = browse(auth);
    await browser.go(await browser.start());
    const source = { headers: { cookie: [...browser.jar].map(([name, value]) => `${name}=${value}`).join("; ") } };

    expect(await auth.getSession(source)).toMatchObject({ userId: "42" });
    expect(validateSession).toHaveBeenLastCalledWith({ userId: "42", token: "private", iat: expect.any(Number), exp: expect.any(Number) });
    vi.advanceTimersByTime(60_000);
    expect(await auth.renewSessionCookie(source)).not.toBeNull();

    blocked.add("42");
    expect(await auth.getSession(source)).toBeNull();
    expect(await auth.getClientSession(source)).toBeNull();
    expect(await auth.renewSessionCookie(source)).toBeNull();
    const response = await browser.go("/api/auth/session");
    expect(await response.json()).toBeNull();
    expect(response.headers.getSetCookie()).toEqual([]);
    const link = await browser.go("/api/auth/link/idp", { method: "POST" });
    expect(link.headers.get("location")).toBe("https://app.test/login?error=login_required");
  });

  it("can revoke the sessions older than a date, even if renewed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let validFrom = 0;
    const auth = create({ session: { maxAge: 100 }, validateSession: ({ iat }) => iat >= validFrom });
    const old = await auth.createSessionCookie({ userId: "1" });
    vi.advanceTimersByTime(60_000);
    const renewed = (await auth.renewSessionCookie({ headers: { cookie: `${old.name}=${old.value}` } }))!;
    validFrom = Date.now() / 1000;
    expect(await auth.getSession({ headers: { cookie: `${renewed.name}=${renewed.value}` } })).toBeNull();
  });

  it("does not hide its own errors", async () => {
    const auth = create({ validateSession: () => Promise.reject(new Error("database down")) });
    const { name, value } = await auth.createSessionCookie({ userId: "1" });
    await expect(auth.getSession({ headers: { cookie: `${name}=${value}` } })).rejects.toThrow("database down");
  });
});

describe("failed logins", () => {
  const fail = async (config: Partial<NicaConfig<Data, { userId: string }>>, run: (browser: ReturnType<typeof browse>) => Promise<Response>) => {
    const onError = vi.fn();
    const browser = browse(create({ errorPage: "/login?from=auth", onError, ...config }));
    const response = await run(browser);
    expect(await browser.session()).toBeNull();
    expect(browser.jar.size).toBe(0);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(NicaError), expect.any(Request));
    const url = new URL(response.headers.get("location")!);
    expect(url.pathname + url.search).toBe(`/login?from=auth&error=${onError.mock.calls[0]![0].code}`);
    return url.searchParams.get("error");
  };

  it("reports a login that this browser did not start", async () => {
    const url = await browse(create()).start();
    expect(await fail({}, (browser) => browser.go(url))).toBe("login_expired");
  });

  it("reports a login that took too long, even if the browser kept the cookie", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const code = await fail({}, async (browser) => {
      const url = await browser.start();
      vi.advanceTimersByTime(601_000);
      return browser.go(url);
    });
    expect(code).toBe("login_expired");
  });

  it("reports a callback that belongs to the login of another browser", async () => {
    const onError = vi.fn();
    const auth = create({ onError });
    const attacker = await browse(auth).start();
    const browser = browse(auth);
    await browser.start();
    await browser.go(attacker);
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: "login_expired" });
    expect(await browser.session()).toBeNull();
  });

  it("checks the whole state, not only the part in the name of the cookie", async () => {
    const code = await fail({}, async (browser) => browser.go((await browser.start()).replace(/state=(.{8})[^&]+/, "state=$1forged")));
    expect(code).toBe("invalid_state");
  });

  it("reports a callback of another provider", async () => {
    const code = await fail({}, async (browser) => browser.go((await browser.start()).replace("/idp?", "/other%20idp?")));
    expect(code).toBe("invalid_state");
  });

  it("reports a user who cancelled", async () => {
    expect(await fail({}, async (browser) => browser.go(await browser.start(undefined, { error: "access_denied" })))).toBe("access_denied");
  });

  it("reports a provider that is down", async () => {
    mockFetch({ "https://idp.test/token": () => json({}, 503) });
    expect(await fail({}, async (browser) => browser.go(await browser.start()))).toBe("token_request_failed");
  });

  it("reports a login rejected by onLogin", async () => {
    expect(await fail({ onLogin: () => null }, async (browser) => browser.go(await browser.start()))).toBe("login_rejected");
  });

  it("reports a session that browsers would silently drop", async () => {
    const onLogin = () => ({ userId: "x".repeat(4000) });
    expect(await fail({ onLogin }, async (browser) => browser.go(await browser.start()))).toBe("session_too_large");
  });

  it("answers with plain text and logs the error by default", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await browse(create({ onError: undefined })).go("/api/auth/callback/idp");
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Login failed: login_expired");
    expect(log).toHaveBeenCalledOnce();
  });

  it("does not hide errors thrown by onLogin", async () => {
    const onLogin = () => Promise.reject(new Error("database down"));
    const browser = browse(create({ onLogin }));
    await expect(browser.go(await browser.start())).rejects.toThrow("database down");
  });
});

describe("session", () => {
  const cookieHeader = async (auth: Auth, data: Data = { userId: "1" }) => {
    const { name, value } = await auth.createSessionCookie(data);
    return { name, value, headers: { cookie: `a=1; ${name}=${value}; b=2` } };
  };

  it("is read from any kind of request", async () => {
    const auth = create();
    const { name, value, headers } = await cookieHeader(auth);
    const cookies = { get: (key: string) => (key === name ? { value } : undefined) };
    for (const source of [new Request("https://app.test", { headers }), { headers }, { cookies }]) {
      expect(await auth.getSession(source)).toMatchObject({ userId: "1" });
    }
    for (const source of [new Request("https://app.test"), { headers: {} }, { cookies: { get: () => undefined } }]) {
      expect(await auth.getSession(source)).toBeNull();
    }
  });

  it("keeps non-ASCII text", async () => {
    const auth = create();
    expect(await auth.getSession(await cookieHeader(auth, { userId: "è-🎉" }))).toMatchObject({ userId: "è-🎉" });
  });

  it("cannot be read, changed or forged", async () => {
    const auth = create();
    const { name, value } = await cookieHeader(auth, { userId: "readable" });
    expect(Buffer.from(value, "base64url").toString("latin1")).not.toContain("readable");

    const flipped = value.slice(0, 60) + (value[60] === "A" ? "B" : "A") + value.slice(61);
    const { value: foreign } = await cookieHeader(create({ secret: "y".repeat(32) }));
    for (const forged of [flipped, value.slice(0, -4), foreign, "", "a", "%%%", "e30"]) {
      expect(await auth.getSession({ headers: { cookie: `${name}=${forged}` } })).toBeNull();
    }
  });

  // In nica 0.9 anyone could use the cookie of a login in progress as a session.
  it("does not accept a login cookie", async () => {
    const auth = create();
    const browser = browse(auth);
    await browser.start();
    const [login] = browser.jar.values();
    expect(login).toBeDefined();
    expect(await auth.getSession({ headers: { cookie: `__Host-nica_session=${login}` } })).toBeNull();
  });

  it("expires after maxAge, together with its cookie", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const auth = create({ session: { maxAge: 60 } });
    expect((await auth.createSessionCookie({ userId: "1" })).maxAge).toBe(60);
    const request = await cookieHeader(auth);
    vi.advanceTimersByTime(59_000);
    expect(await auth.getSession(request)).not.toBeNull();
    vi.advanceTimersByTime(2_000);
    expect(await auth.getSession(request)).toBeNull();
  });

  it("is renewed only past half of its duration, keeping the time of the login", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const auth = create({ session: { maxAge: 100 } });
    const request = await cookieHeader(auth);
    const { iat } = (await auth.getSession(request))!;

    vi.advanceTimersByTime(49_000);
    expect(await auth.renewSessionCookie(request)).toBeNull();
    vi.advanceTimersByTime(2_000);
    const cookie = (await auth.renewSessionCookie(request))!;
    expect(cookie.maxAge).toBe(100);
    expect(await auth.getSession({ headers: { cookie: `${cookie.name}=${cookie.value}` } })).toEqual({ userId: "1", iat, exp: iat + 151 });

    vi.advanceTimersByTime(50_000);
    expect(await auth.renewSessionCookie(request)).toBeNull();
  });

  it("is renewed by the session route", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const auth = create({ session: { maxAge: 100 } });
    const { headers } = await cookieHeader(auth);
    const request = () => auth.handler(new Request("https://app.test/api/auth/session", { headers }));
    expect((await request()).headers.getSetCookie()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    const response = await request();
    expect(await response.json()).toEqual({ userId: "1" });
    expect(response.headers.getSetCookie()).toEqual([expect.stringMatching(/^__Host-nica_session=.+Max-Age=100/)]);
  });

  it("survives the rotation of the secret", async () => {
    const newSecret = "y".repeat(32);
    const oldRequest = await cookieHeader(create());
    const rotated = create({ secret: [newSecret, secret] });
    expect(await rotated.getSession(oldRequest)).not.toBeNull();
    expect(await create({ secret: newSecret }).getSession(oldRequest)).toBeNull();
    expect(await create({ secret: newSecret }).getSession(await cookieHeader(rotated))).not.toBeNull();
  });

  it("uses the safest cookie that the configuration allows", async () => {
    const serialized = async (config: Partial<NicaConfig<Data, { userId: string }>>) =>
      serializeCookie(await create(config).createSessionCookie({ userId: "1" })).replace(/=[\w-]+;/, "=…;");

    expect(await serialized({})).toBe("__Host-nica_session=…; Path=/; Max-Age=604800; SameSite=Lax; HttpOnly; Secure");
    expect(await serialized({ session: { cookieDomain: "app.test", cookieName: "sid" } })).toBe(
      "__Secure-sid=…; Path=/; Max-Age=604800; SameSite=Lax; Domain=app.test; HttpOnly; Secure",
    );
    expect(await serialized({ baseUrl: "http://localhost:3000" })).toBe("nica_session=…; Path=/; Max-Age=604800; SameSite=Lax; HttpOnly");
  });
});

describe("other routes", () => {
  const loggedIn = async (config?: Partial<NicaConfig<Data, { userId: string }>>) => {
    const browser = browse(create(config));
    await browser.go(await browser.start());
    expect(await browser.session()).not.toBeNull();
    return browser;
  };

  it("exposes only the client session", async () => {
    const response = await (await loggedIn()).go("/api/auth/session");
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ userId: "42" });
    expect(await (await browse(create()).go("/api/auth/session")).json()).toBeNull();
  });

  it("exposes nothing until clientSession is configured", async () => {
    const browser = await loggedIn({ clientSession: undefined });
    await expect(browser.go("/api/auth/session")).rejects.toMatchObject({ code: "invalid_config" });
  });

  it("logs out from a form", async () => {
    const browser = await loggedIn({ afterLogout: "/bye", session: { cookieDomain: "app.test" } });
    const response = await browser.go("/api/auth/logout", { method: "POST" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.test/bye");
    // Browsers delete a cookie only if the domain matches.
    expect(response.headers.get("set-cookie")).toContain("Domain=app.test");
    expect(await browser.session()).toBeNull();
  });

  it("logs out from fetch", async () => {
    const browser = await loggedIn();
    expect((await browser.go("/api/auth/logout", { method: "POST", headers: { accept: "application/json" } })).status).toBe(204);
    expect(await browser.session()).toBeNull();
  });

  it.each([
    [{ "sec-fetch-site": "cross-site", origin: "https://evil.test" }, 403],
    [{ "sec-fetch-site": "same-site", origin: "https://blog.app.test" }, 403],
    [{ origin: "https://evil.test" }, 403],
    [{ origin: "null" }, 403],
    [{ "sec-fetch-site": "same-origin", origin: "null" }, 303],
    [{ origin: "https://app.test" }, 303],
  ])("with headers %j, a logout responds with %i", async (headers, status) => {
    const browser = await loggedIn();
    expect((await browser.go("/api/auth/logout", { method: "POST", headers: headers as Record<string, string> })).status).toBe(status);
    expect((await browser.session()) === null).toBe(status === 303);
  });

  it.each([
    "GET /",
    "GET /api/auth",
    "GET /api/auth/",
    "GET /api/auth/unknown",
    "GET /api/auth/login",
    "GET /api/auth/login/",
    "GET /api/auth/login/unknown",
    "GET /api/auth/login/constructor",
    "GET /api/auth/login/idp/more",
    "GET /api/auth/logout",
    "GET /api/auth/session/idp",
    "POST /api/auth/login/idp",
    "POST /api/auth/callback/idp",
  ])("responds to %s with 404", async (route) => {
    const [method, path] = route.split(" ") as [string, string];
    expect((await browse(create()).go(path, { method })).status).toBe(404);
  });

  it("responds to a malformed provider name with 404", async () => {
    expect((await browse(create()).go("/api/auth/login/%E0%A4%A")).status).toBe(404);
  });
});
