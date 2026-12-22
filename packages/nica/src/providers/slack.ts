import { oauth2, type Provider, type ProviderOptions } from "./oauth2.js";
import { getOidcProfile, OIDC_SCOPES } from "./oidc.js";

export const slack = (options: ProviderOptions): Provider =>
  oauth2({
    ...options,
    authorizationUrl: "https://slack.com/openid/connect/authorize",
    tokenUrl: "https://slack.com/api/openid.connect.token",
    scopes: options.scopes ?? OIDC_SCOPES,
    // On Slack, PKCE is an irreversible opt-in that turns the app into a public client.
    pkce: false,
    getProfile: (tokens) => getOidcProfile("https://slack.com/api/openid.connect.userInfo", tokens),
  });
