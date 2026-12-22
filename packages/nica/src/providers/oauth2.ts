import type { Tokens } from "../oauth.js";

/** Options shared by all providers. */
export type ProviderOptions = {
  clientId: string;
  clientSecret: string;
  /** Replaces the default scopes. */
  scopes?: string[];
  /** Extra parameters for the authorization URL, e.g. `{ prompt: "select_account" }`. */
  authorizationParams?: Record<string, string>;
};

export type Endpoints = {
  authorizationUrl: string;
  tokenUrl: string;
  /** How the token endpoint receives the client credentials. */
  tokenAuthMethod: "client_secret_post" | "client_secret_basic";
};

/** What `getProfile` returns. Missing values can be `null`, as most APIs return them. */
export type ProviderProfile = {
  id: string | number;
  email?: string | null;
  /** Set it only if the provider guarantees it. */
  emailVerified?: boolean | null;
  name?: string | null;
  username?: string | null;
  picture?: string | null;
  raw: Record<string, unknown>;
};

export type Provider = Required<ProviderOptions> & {
  pkce: boolean;
  endpoints: () => Endpoints | Promise<Endpoints>;
  getProfile: (tokens: Tokens) => Promise<ProviderProfile>;
};

export type OAuth2Options = ProviderOptions & {
  authorizationUrl: string;
  tokenUrl: string;
  /** Default: `"client_secret_post"`. */
  tokenAuthMethod?: Endpoints["tokenAuthMethod"];
  /** Default: `true`. Providers that do not support PKCE usually ignore it. */
  pkce?: boolean;
  /** Fetches the user's profile. */
  getProfile: Provider["getProfile"];
};

/** Any OAuth 2.0 provider. If it supports OpenID Connect, use `oidc` instead. */
export function oauth2(options: OAuth2Options): Provider {
  const { clientId, clientSecret, authorizationUrl, tokenUrl, getProfile } = options;
  const { scopes = [], authorizationParams = {}, tokenAuthMethod = "client_secret_post", pkce = true } = options;
  return {
    clientId,
    clientSecret,
    scopes,
    authorizationParams,
    pkce,
    endpoints: () => ({ authorizationUrl, tokenUrl, tokenAuthMethod }),
    getProfile,
  };
}
