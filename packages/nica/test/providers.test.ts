import { describe, expect, it } from "vitest";
import {
  createOAuthClient,
  discord,
  facebook,
  github,
  google,
  linkedin,
  microsoft,
  oidc,
  type Provider,
  type ProviderOptions,
  slack,
  twitch,
  x,
} from "../src/index.js";
import { json, mockFetch, sentHeaders } from "./helpers.js";

const credentials = { clientId: "id", clientSecret: "secret" };
const redirectUri = "https://app.test/callback";

async function login(provider: Provider, routes: Record<string, unknown>) {
  const { tokenUrl } = await provider.endpoints();
  mockFetch({ [tokenUrl]: { access_token: "at" }, ...routes });
  const client = createOAuthClient({ provider });
  const input = { params: new URLSearchParams({ state: "s", code: "c" }), redirectUri, state: "s", codeVerifier: "v" };
  return (await client.callback("provider", input)).profile;
}

const claims = { sub: "1", email: "a@b.test", email_verified: true, name: "Ada", picture: "https://p.test/a.png" };
const oidcProfile = { id: "1", email: "a@b.test", emailVerified: true, name: "Ada", picture: "https://p.test/a.png" };

type Case = {
  create: (options: ProviderOptions) => Provider;
  pkce: boolean;
  tokenUrl: string;
  routes: Record<string, unknown>;
  profile: Record<string, unknown>;
};

const cases: Record<string, Case> = {
  google: {
    create: google,
    pkce: true,
    tokenUrl: "https://oauth2.googleapis.com/token",
    routes: { "https://openidconnect.googleapis.com/v1/userinfo": claims },
    profile: oidcProfile,
  },
  linkedin: {
    create: linkedin,
    pkce: false,
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    routes: { "https://api.linkedin.com/v2/userinfo": { ...claims, email_verified: "true" } },
    profile: oidcProfile,
  },
  slack: {
    create: slack,
    pkce: false,
    tokenUrl: "https://slack.com/api/openid.connect.token",
    routes: { "https://slack.com/api/openid.connect.userInfo": { ok: true, ...claims } },
    profile: oidcProfile,
  },
  github: {
    create: github,
    pkce: true,
    tokenUrl: "https://github.com/login/oauth/access_token",
    routes: {
      "https://api.github.com/user": { id: 1, login: "ada", name: null, email: null, avatar_url: "https://p.test/a.png" },
      "https://api.github.com/user/emails": [
        { email: "old@b.test", primary: false, verified: true },
        { email: "a@b.test", primary: true, verified: true },
      ],
    },
    profile: { id: "1", email: "a@b.test", emailVerified: true, username: "ada", picture: "https://p.test/a.png" },
  },
  discord: {
    create: discord,
    pkce: true,
    tokenUrl: "https://discord.com/api/oauth2/token",
    routes: {
      "https://discord.com/api/users/@me": {
        id: "1",
        username: "ada",
        global_name: "Ada L.",
        avatar: "hash",
        email: "a@b.test",
        verified: false,
      },
    },
    profile: {
      id: "1",
      email: "a@b.test",
      emailVerified: false,
      name: "Ada L.",
      username: "ada",
      picture: "https://cdn.discordapp.com/avatars/1/hash.png",
    },
  },
  facebook: {
    create: facebook,
    pkce: false,
    tokenUrl: "https://graph.facebook.com/v25.0/oauth/access_token",
    routes: {
      "https://graph.facebook.com/v25.0/me?fields=id,name,email,picture": {
        id: "1",
        name: "Ada",
        email: "a@b.test",
        picture: { data: { url: "https://p.test/a.png" } },
      },
    },
    profile: { id: "1", email: "a@b.test", name: "Ada", picture: "https://p.test/a.png" },
  },
  microsoft: {
    create: microsoft,
    pkce: true,
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    routes: { "https://graph.microsoft.com/v1.0/me": { id: "1", displayName: "Ada", mail: null, userPrincipalName: "a@b.test" } },
    profile: { id: "1", email: "a@b.test", name: "Ada" },
  },
  twitch: {
    create: twitch,
    pkce: true,
    tokenUrl: "https://id.twitch.tv/oauth2/token",
    routes: {
      "https://api.twitch.tv/helix/users": {
        data: [{ id: "1", login: "ada", display_name: "Ada", profile_image_url: "https://p.test/a.png", email: "a@b.test" }],
      },
    },
    profile: { ...oidcProfile, username: "ada" },
  },
  x: {
    create: x,
    pkce: true,
    tokenUrl: "https://api.x.com/2/oauth2/token",
    routes: { "https://api.x.com/2/users/me?user.fields=profile_image_url": { data: { id: "1", name: "Ada", username: "ada" } } },
    profile: { id: "1", name: "Ada", username: "ada" },
  },
};

describe.each(Object.entries(cases))("%s", (_, { create, pkce, tokenUrl, routes, profile }) => {
  const provider = create(credentials);
  const withEvery = (response: () => Response) => Object.fromEntries(Object.keys(routes).map((url) => [url, response]));

  it("returns a normalized profile", async () => {
    const { raw, ...rest } = await login(provider, routes);
    expect(rest).toEqual(profile);
    expect(raw).toBeTypeOf("object");
  });

  it("uses the documented endpoints and PKCE support", async () => {
    expect((await provider.endpoints()).tokenUrl).toBe(tokenUrl);
    expect(provider.pkce).toBe(pkce);
  });

  it("accepts custom scopes", () => {
    expect(provider.scopes.length).toBeGreaterThan(0);
    expect(create({ ...credentials, scopes: ["custom"] }).scopes).toEqual(["custom"]);
  });

  it("fails when the profile is empty or not accessible", async () => {
    await expect(
      login(
        provider,
        withEvery(() => json({})),
      ),
    ).rejects.toMatchObject({ code: "profile_request_failed" });
    await expect(
      login(
        provider,
        withEvery(() => json({}, 401)),
      ),
    ).rejects.toMatchObject({ code: "profile_request_failed" });
  });
});

describe("provider details", () => {
  it("lets microsoft restrict the tenant", async () => {
    const { authorizationUrl, tokenUrl } = await microsoft({ ...credentials, tenant: "acme" }).endpoints();
    expect(authorizationUrl).toBe("https://login.microsoftonline.com/acme/oauth2/v2.0/authorize");
    expect(tokenUrl).toBe("https://login.microsoftonline.com/acme/oauth2/v2.0/token");
  });

  it("authenticates to x with the Basic header it requires", async () => {
    expect((await x(credentials).endpoints()).tokenAuthMethod).toBe("client_secret_basic");
  });

  it("sends the client id to twitch", async () => {
    const provider = twitch(credentials);
    const fetch = mockFetch(cases.twitch!.routes);
    await provider.getProfile({ accessToken: "at", raw: {} });
    expect(sentHeaders(fetch, 0).get("client-id")).toBe("id");
    expect(sentHeaders(fetch, 0).get("authorization")).toBe("Bearer at");
  });

  it("checks the public email of github", async () => {
    const user = { id: 1, login: "ada", email: "public@b.test" };
    const withEmails = (emails: unknown) =>
      login(github(credentials), { "https://api.github.com/user": user, "https://api.github.com/user/emails": emails });

    const known = await withEmails([
      { email: "a@b.test", primary: true, verified: true },
      { email: "public@b.test", primary: false, verified: false },
    ]);
    expect(known).toMatchObject({ email: "public@b.test", emailVerified: false });

    const forbidden = await withEmails(() => json({ message: "Not Found" }, 404));
    expect(forbidden.email).toBe("public@b.test");
    expect(forbidden.emailVerified).toBeUndefined();
  });
});

describe("oidc", () => {
  const issuer = "https://idp.test/realm";
  const metadata = {
    issuer,
    authorization_endpoint: "https://idp.test/authorize",
    token_endpoint: "https://idp.test/token",
    userinfo_endpoint: "https://idp.test/userinfo",
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
  };
  const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
  const routes = {
    [discoveryUrl]: metadata,
    "https://idp.test/token": { access_token: "at" },
    "https://idp.test/userinfo": { ...claims, preferred_username: "ada" },
  };

  it("discovers the endpoints once, at the first use", async () => {
    const fetch = mockFetch(routes);
    const client = createOAuthClient({ idp: oidc({ ...credentials, issuer }) });
    expect(fetch).not.toHaveBeenCalled();

    const { url, state, codeVerifier } = await client.authorize("idp", { redirectUri });
    expect(url).toMatch(/^https:\/\/idp\.test\/authorize\?/);
    const params = new URLSearchParams({ state, code: "c" });
    const { profile } = await client.callback("idp", { params, redirectUri, state, codeVerifier });
    expect(profile).toMatchObject({ ...oidcProfile, username: "ada" });
    expect(fetch.mock.calls.filter(([url]) => url === discoveryUrl)).toHaveLength(1);
  });

  it.each([
    [["client_secret_post"], "client_secret_post"],
    [["client_secret_basic"], "client_secret_basic"],
    [undefined, "client_secret_basic"],
  ])("with the methods %j, authenticates with %s", async (methods, expected) => {
    mockFetch({ [discoveryUrl]: { ...metadata, token_endpoint_auth_methods_supported: methods } });
    expect((await oidc({ ...credentials, issuer }).endpoints()).tokenAuthMethod).toBe(expected);
  });

  it("rejects metadata of another issuer or without a userinfo endpoint", async () => {
    mockFetch({ [discoveryUrl]: { ...metadata, issuer: "https://evil.test" } });
    await expect(oidc({ ...credentials, issuer }).endpoints()).rejects.toThrow("expected issuer");
    mockFetch({ [discoveryUrl]: { ...metadata, userinfo_endpoint: undefined } });
    await expect(oidc({ ...credentials, issuer }).endpoints()).rejects.toThrow("no userinfo endpoint");
  });

  it("tries again after a failed discovery", async () => {
    const client = createOAuthClient({ idp: oidc({ ...credentials, issuer }) });
    mockFetch({ [discoveryUrl]: () => json({}, 503) });
    await expect(client.authorize("idp", { redirectUri })).rejects.toMatchObject({ code: "authorization_failed" });
    mockFetch(routes);
    await expect(client.authorize("idp", { redirectUri })).resolves.toBeDefined();
  });
});
