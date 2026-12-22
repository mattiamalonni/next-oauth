import { requestJson, requestResource } from "../http.js";
import type { Tokens } from "../oauth.js";
import type { Endpoints, Provider, ProviderOptions, ProviderProfile } from "./oauth2.js";

export const OIDC_SCOPES = ["openid", "profile", "email"];

/** Reads the standard claims (OpenID Connect Core §5.1) from a userinfo endpoint. */
export async function getOidcProfile(userInfoUrl: string, { accessToken }: Tokens): Promise<ProviderProfile> {
  const raw = await requestResource<Record<string, unknown> & Record<"sub" | "email" | "name" | "preferred_username" | "picture", string>>(
    userInfoUrl,
    accessToken,
  );
  return {
    id: raw.sub,
    email: raw.email,
    // Some providers send a string.
    emailVerified: raw.email_verified === undefined ? undefined : String(raw.email_verified) === "true",
    name: raw.name,
    username: raw.preferred_username,
    picture: raw.picture,
    raw,
  };
}

type Metadata = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  token_endpoint_auth_methods_supported?: string[];
};

async function discover(issuer: string): Promise<Endpoints & { userInfoUrl: string }> {
  const metadata = await requestJson<Metadata>(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`);
  if (metadata.issuer !== issuer) throw new Error(`expected issuer "${issuer}", but the server is "${metadata.issuer}"`);
  if (!metadata.userinfo_endpoint) throw new Error(`"${issuer}" has no userinfo endpoint`);
  return {
    authorizationUrl: metadata.authorization_endpoint,
    tokenUrl: metadata.token_endpoint,
    userInfoUrl: metadata.userinfo_endpoint,
    // The specification makes Basic the default when the server does not say.
    tokenAuthMethod: metadata.token_endpoint_auth_methods_supported?.includes("client_secret_post") ? "client_secret_post" : "client_secret_basic",
  };
}

export type OidcOptions = ProviderOptions & {
  /** Issuer URL, exactly as the provider declares it: the part before `/.well-known/openid-configuration`. */
  issuer: string;
  /** Default: `true`. */
  pkce?: boolean;
};

/** Any OpenID Connect provider: Auth0, Okta, Keycloak, Authentik, ... Endpoints are discovered at the first login. */
export function oidc({ issuer, clientId, clientSecret, scopes = OIDC_SCOPES, authorizationParams = {}, pkce = true }: OidcOptions): Provider {
  let discovery: ReturnType<typeof discover> | undefined;
  const endpoints = () => {
    discovery ??= discover(issuer).catch((error: unknown) => {
      // Do not remember failures, so that the next login tries again.
      discovery = undefined;
      throw error;
    });
    return discovery;
  };

  return {
    clientId,
    clientSecret,
    scopes,
    authorizationParams,
    pkce,
    endpoints,
    getProfile: async (tokens) => getOidcProfile((await endpoints()).userInfoUrl, tokens),
  };
}
