import { oauth2, type Provider, type ProviderOptions } from "./oauth2.js";
import { getOidcProfile, OIDC_SCOPES } from "./oidc.js";

/** Requires the "Sign In with LinkedIn using OpenID Connect" product. */
export const linkedin = (options: ProviderOptions): Provider =>
  oauth2({
    ...options,
    authorizationUrl: "https://www.linkedin.com/oauth/v2/authorization",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    scopes: options.scopes ?? OIDC_SCOPES,
    // LinkedIn only offers PKCE to native apps, on a separate endpoint and on request.
    pkce: false,
    getProfile: (tokens) => getOidcProfile("https://api.linkedin.com/v2/userinfo", tokens),
  });
