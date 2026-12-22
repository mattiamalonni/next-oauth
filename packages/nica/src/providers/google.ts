import { oauth2, type Provider, type ProviderOptions } from "./oauth2.js";
import { getOidcProfile, OIDC_SCOPES } from "./oidc.js";

export const google = (options: ProviderOptions): Provider =>
  oauth2({
    ...options,
    authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes: options.scopes ?? OIDC_SCOPES,
    getProfile: (tokens) => getOidcProfile("https://openidconnect.googleapis.com/v1/userinfo", tokens),
  });
