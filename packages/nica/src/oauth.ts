import { randomToken, sha256 } from "./crypto.js";
import { NicaError, type NicaErrorCode } from "./errors.js";
import { requestJson } from "./http.js";
import type { Provider } from "./providers/oauth2.js";

export type Tokens = {
  accessToken: string;
  refreshToken?: string;
  /** Not validated: nica reads the profile from the provider instead. */
  idToken?: string;
  /** When the access token expires, if the provider says it. */
  expiresAt?: Date;
  /** The provider's original response. */
  raw: Record<string, unknown>;
};

export type Profile = {
  /** Stable and unique within the provider. Identify users by `provider` and `id`, never by email alone. */
  id: string;
  email?: string;
  /**
   * `true` only if the provider guarantees that the user owns `email`; `undefined` if it does not say.
   * Do not link accounts by email unless this is `true`.
   */
  emailVerified?: boolean;
  /** Display name. */
  name?: string;
  username?: string;
  /** Avatar URL. */
  picture?: string;
  /** The provider's original response. */
  raw: Record<string, unknown>;
};

/** A completed login. */
export type Login<Name extends string = string> = { provider: Name; profile: Profile; tokens: Tokens };

export type AuthorizationRequest = {
  /** Where to redirect the user. */
  url: string;
  /** Store both values where only this browser can return them, and pass them to `callback()`. */
  state: string;
  codeVerifier: string;
};

export type CallbackInput = {
  /** Query parameters received by the callback. */
  params: URLSearchParams;
  /** The same value passed to `authorize()`. */
  redirectUri: string;
  /** Values returned by `authorize()`. */
  state: string;
  codeVerifier: string;
};

export type Providers = Record<string, Provider>;

/** Suggests the configured names, but accepts any string, since names usually come from a URL. */
type AnyName<Name extends string> = Name | (string & {});

export type OAuthClient<Name extends string = string> = {
  /** Builds the URL that starts a login. */
  authorize: (provider: AnyName<Name>, options: { redirectUri: string }) => Promise<AuthorizationRequest>;
  /** Validates a callback, exchanges its code for tokens and fetches the user's profile. */
  callback: (provider: AnyName<Name>, input: CallbackInput) => Promise<Login<Name>>;
  /** Gets a new access token. Store the returned `refreshToken`: some providers replace it every time. */
  refreshTokens: (provider: AnyName<Name>, refreshToken: string) => Promise<Tokens>;
};

const cleanString = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

function parseTokens(raw: Record<string, unknown>): Tokens {
  const accessToken = cleanString(raw.access_token);
  if (!accessToken) throw new Error("the response has no access token");
  // Some providers send a string.
  const expiresIn = Number(raw.expires_in);
  return {
    accessToken,
    refreshToken: cleanString(raw.refresh_token),
    idToken: cleanString(raw.id_token),
    expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : undefined,
    raw,
  };
}

/** Form encoding of a single value, which RFC 6749 §2.3.1 requires in the Basic header. */
const formEncode = (value: string): string => new URLSearchParams([["", value]]).toString().slice(1);

async function requestTokens(provider: Provider, params: Record<string, string>): Promise<Tokens> {
  const { clientId, clientSecret } = provider;
  const { tokenUrl, tokenAuthMethod } = await provider.endpoints();
  const body = new URLSearchParams(params);
  const headers: Record<string, string> = {};

  if (tokenAuthMethod === "client_secret_basic") {
    headers.Authorization = `Basic ${btoa(`${formEncode(clientId)}:${formEncode(clientSecret)}`)}`;
  } else {
    body.set("client_id", clientId);
    body.set("client_secret", clientSecret);
  }
  return parseTokens(await requestJson(tokenUrl, { method: "POST", headers, body }));
}

async function requestProfile(provider: Provider, tokens: Tokens): Promise<Profile> {
  const { id, emailVerified, raw, ...profile } = await provider.getProfile(tokens);
  // Without this check, a malformed response would give all its users the same identity.
  if (typeof id !== "number" && !cleanString(id)) throw new Error("the profile has no id");
  return {
    id: String(id),
    email: cleanString(profile.email),
    emailVerified: typeof emailVerified === "boolean" ? emailVerified : undefined,
    name: cleanString(profile.name),
    username: cleanString(profile.username),
    picture: cleanString(profile.picture),
    raw,
  };
}

/**
 * The OAuth flow alone, for apps that manage cookies and sessions on their own. Most apps should use `createNica`.
 */
export function createOAuthClient<const P extends Providers>(providers: P): OAuthClient<Extract<keyof P, string>> {
  type Name = Extract<keyof P, string>;

  for (const [name, { clientId, clientSecret }] of Object.entries(providers)) {
    const missing = !clientId ? "clientId" : !clientSecret ? "clientSecret" : undefined;
    if (missing) throw new NicaError("invalid_config", `Provider "${name}" has no ${missing}. Is the environment variable set?`, { provider: name });
  }

  // hasOwn, because names usually come from a URL: "constructor" must not find an inherited property.
  const find = (name: string): Provider => {
    const provider = Object.hasOwn(providers, name) ? providers[name] : undefined;
    if (!provider) throw new NicaError("unknown_provider", `Provider "${name}" is not configured`, { provider: name });
    return provider;
  };

  const attempt = async <T>(code: NicaErrorCode, action: string, name: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (cause) {
      const reason = cause instanceof Error ? `: ${cause.message}` : "";
      throw new NicaError(code, `${action} failed for provider "${name}"${reason}`, { provider: name, cause });
    }
  };

  return {
    authorize: async (name, { redirectUri }) => {
      const provider = find(name);
      const { authorizationUrl } = await attempt("authorization_failed", "Discovery", name, async () => provider.endpoints());
      const state = randomToken();
      const codeVerifier = randomToken();

      const url = new URL(authorizationUrl);
      const params = {
        ...provider.authorizationParams,
        response_type: "code",
        client_id: provider.clientId,
        redirect_uri: redirectUri,
        ...(provider.scopes.length > 0 && { scope: provider.scopes.join(" ") }),
        state,
        ...(provider.pkce && { code_challenge: await sha256(codeVerifier), code_challenge_method: "S256" }),
      };
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

      return { url: url.href, state, codeVerifier };
    },

    callback: async (name, { params, redirectUri, state, codeVerifier }) => {
      const provider = find(name);

      // First of all: until the state is verified, nothing else in the request can be trusted.
      if (!state || params.get("state") !== state) {
        throw new NicaError("invalid_state", `The callback of provider "${name}" does not match the login that was started`, { provider: name });
      }

      const code = params.get("code");
      if (!code) {
        const error = params.get("error") ?? "no authorization code";
        const description = params.get("error_description");
        throw new NicaError(
          error === "access_denied" ? "access_denied" : "authorization_failed",
          `Provider "${name}" refused the login: ${error}${description ? ` (${description})` : ""}`,
          { provider: name },
        );
      }

      const tokens = await attempt("token_request_failed", "Token request", name, () =>
        requestTokens(provider, {
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          ...(provider.pkce && { code_verifier: codeVerifier }),
        }),
      );
      const profile = await attempt("profile_request_failed", "Profile request", name, () => requestProfile(provider, tokens));
      return { provider: name as Name, profile, tokens };
    },

    refreshTokens: async (name, refreshToken) => {
      const provider = find(name);
      const tokens = await attempt("token_request_failed", "Token refresh", name, () =>
        requestTokens(provider, { grant_type: "refresh_token", refresh_token: refreshToken }),
      );
      return { ...tokens, refreshToken: tokens.refreshToken ?? refreshToken };
    },
  };
}
