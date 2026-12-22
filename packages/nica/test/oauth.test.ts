import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createOAuthClient, NicaError, oauth2 } from "../src/index.js";
import { json, mockFetch, sentBody, sentHeaders } from "./helpers.js";

const redirectUri = "https://app.test/callback";
const options = {
  clientId: "client id",
  clientSecret: "s:cret",
  authorizationUrl: "https://idp.test/authorize?tenant=acme",
  tokenUrl: "https://idp.test/token",
  scopes: ["a", "b"],
  getProfile: async () => ({ id: 42, email: null, name: "Ada", raw: {} }),
};
const client = createOAuthClient({
  idp: oauth2(options),
  basic: oauth2({ ...options, tokenAuthMethod: "client_secret_basic" }),
  plain: oauth2({ ...options, pkce: false, scopes: [] }),
});

const callback = (query: Record<string, string>, provider = "idp") =>
  client.callback(provider, { params: new URLSearchParams(query), redirectUri, state: "s", codeVerifier: "v" });

describe("createOAuthClient", () => {
  it.each(["clientId", "clientSecret"])("rejects a provider without %s", (field) => {
    const create = () => createOAuthClient({ idp: oauth2({ ...options, [field]: undefined }) });
    expect(create).toThrow(expect.objectContaining({ code: "invalid_config", provider: "idp" }));
    expect(create).toThrow(field);
  });

  it.each(["unknown", "constructor", "__proto__"])("rejects the provider %s", async (name) => {
    const error = { name: "NicaError", code: "unknown_provider", provider: name };
    await expect(client.authorize(name, { redirectUri })).rejects.toMatchObject(error);
    await expect(callback({ state: "s", code: "c" }, name)).rejects.toMatchObject(error);
    await expect(client.refreshTokens(name, "rt")).rejects.toMatchObject(error);
  });
});

describe("authorize", () => {
  it("builds a URL with state and an S256 challenge", async () => {
    const { url, state, codeVerifier } = await client.authorize("idp", { redirectUri });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe("https://idp.test/authorize");
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      tenant: "acme",
      response_type: "code",
      client_id: "client id",
      redirect_uri: redirectUri,
      scope: "a b",
      state,
      code_challenge: createHash("sha256").update(codeVerifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    expect(codeVerifier).toMatch(/^[\w-]{43}$/);
  });

  it("generates new values every time", async () => {
    const [a, b] = await Promise.all([client.authorize("idp", { redirectUri }), client.authorize("idp", { redirectUri })]);
    expect(new Set([a.state, b.state, a.codeVerifier, b.codeVerifier]).size).toBe(4);
  });

  it("leaves out what the provider does not use", async () => {
    const { searchParams } = new URL((await client.authorize("plain", { redirectUri })).url);
    expect(searchParams.has("code_challenge")).toBe(false);
    expect(searchParams.has("scope")).toBe(false);
  });

  it("does not let authorizationParams replace the state", async () => {
    const custom = createOAuthClient({ idp: oauth2({ ...options, authorizationParams: { prompt: "login", state: "fixed" } }) });
    const { url, state } = await custom.authorize("idp", { redirectUri });
    expect(new URL(url).searchParams.get("prompt")).toBe("login");
    expect(new URL(url).searchParams.getAll("state")).toEqual([state]);
  });
});

describe("callback", () => {
  it("returns tokens and a clean profile", async () => {
    const raw = { access_token: "at", refresh_token: "rt", id_token: "it", expires_in: "3600" };
    const fetch = mockFetch({ "https://idp.test/token": raw });

    const { provider, profile, tokens } = await callback({ state: "s", code: "c" });
    expect(provider).toBe("idp");
    expect(profile).toEqual({ id: "42", name: "Ada", raw: {} });
    expect(tokens).toEqual({ accessToken: "at", refreshToken: "rt", idToken: "it", expiresAt: expect.any(Date), raw });
    expect(Math.round((tokens.expiresAt!.getTime() - Date.now()) / 60_000)).toBe(60);
    expect(sentBody(fetch, 0)).toEqual({
      grant_type: "authorization_code",
      code: "c",
      redirect_uri: redirectUri,
      client_id: "client id",
      client_secret: "s:cret",
      code_verifier: "v",
    });
  });

  it("supports Basic authentication, keeping the secret out of the body", async () => {
    const fetch = mockFetch({ "https://idp.test/token": { access_token: "at" } });
    await callback({ state: "s", code: "c" }, "basic");
    expect(sentHeaders(fetch, 0).get("authorization")).toBe(`Basic ${btoa("client+id:s%3Acret")}`);
    expect(sentBody(fetch, 0)).not.toHaveProperty("client_secret");
  });

  it("does not send a verifier without PKCE", async () => {
    const fetch = mockFetch({ "https://idp.test/token": { access_token: "at" } });
    await callback({ state: "s", code: "c" }, "plain");
    expect(sentBody(fetch, 0)).not.toHaveProperty("code_verifier");
  });

  it("checks the state before anything else", async () => {
    const fetch = mockFetch({});
    const queries: Record<string, string>[] = [{ code: "c" }, { state: "other", code: "c" }, { state: "other", error: "access_denied" }];
    for (const query of queries) {
      await expect(callback(query)).rejects.toMatchObject({ code: "invalid_state" });
    }
    const noState = { params: new URLSearchParams({ state: "", code: "c" }), redirectUri, state: "", codeVerifier: "v" };
    await expect(client.callback("idp", noState)).rejects.toMatchObject({ code: "invalid_state" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("tells a user who cancelled from other refusals", async () => {
    await expect(callback({ state: "s", error: "access_denied" })).rejects.toMatchObject({ code: "access_denied" });
    await expect(callback({ state: "s", error: "invalid_scope", error_description: "nope" })).rejects.toMatchObject({
      code: "authorization_failed",
      message: expect.stringContaining("invalid_scope (nope)"),
    });
    await expect(callback({ state: "s" })).rejects.toMatchObject({ code: "authorization_failed" });
  });

  it.each([
    ["an HTTP error", () => json({ error: "invalid_grant", error_description: "expired" }, 400), "invalid_grant: expired"],
    ["an error with a 200 status", () => json({ error: "bad_verification_code" }), "bad_verification_code"],
    ["an error of Facebook", () => json({ error: { message: "Bad code", code: 100 } }, 400), "Bad code"],
    ["an error of Twitch", () => json({ status: 400, message: "invalid client" }, 400), "invalid client"],
    ["an HTML error page", () => new Response("<html>", { status: 502 }), "HTTP 502"],
    ["an HTML success page", () => new Response("<html>"), "did not return JSON"],
    ["a null body", () => json(null), "Token request failed"],
    ["no access token", () => json({}), "no access token"],
    ["a network failure", () => Promise.reject(new TypeError("fetch failed")), "fetch failed"],
  ])("reports %s of the token endpoint", async (_, response, message) => {
    mockFetch({ "https://idp.test/token": response });
    const error = await callback({ state: "s", code: "c" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NicaError);
    expect(error).toMatchObject({ code: "token_request_failed", provider: "idp", message: expect.stringContaining(message) });
  });

  it.each([undefined, null, "", {}])("rejects a profile whose id is %j", async (id) => {
    mockFetch({ "https://idp.test/token": { access_token: "at" } });
    const { callback } = createOAuthClient({ idp: oauth2({ ...options, getProfile: async () => ({ id: id as string, raw: {} }) }) });
    const result = callback("idp", { params: new URLSearchParams({ state: "s", code: "c" }), redirectUri, state: "s", codeVerifier: "v" });
    await expect(result).rejects.toMatchObject({ code: "profile_request_failed" });
  });
});

describe("refreshTokens", () => {
  it("keeps the refresh token unless the provider replaces it", async () => {
    const fetch = mockFetch({ "https://idp.test/token": { access_token: "new" } });
    expect(await client.refreshTokens("idp", "rt")).toMatchObject({ accessToken: "new", refreshToken: "rt" });
    expect(sentBody(fetch, 0)).toMatchObject({ grant_type: "refresh_token", refresh_token: "rt", client_id: "client id" });

    mockFetch({ "https://idp.test/token": { access_token: "new", refresh_token: "rotated" } });
    expect(await client.refreshTokens("idp", "rt")).toMatchObject({ refreshToken: "rotated" });
  });

  it("reports a revoked token", async () => {
    mockFetch({ "https://idp.test/token": () => json({ error: "invalid_grant" }, 400) });
    await expect(client.refreshTokens("idp", "rt")).rejects.toMatchObject({ code: "token_request_failed" });
  });
});
