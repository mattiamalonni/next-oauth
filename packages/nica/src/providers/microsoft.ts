import { requestResource } from "../http.js";
import { oauth2, type Provider, type ProviderOptions } from "./oauth2.js";

type MicrosoftUser = { id: string; displayName: string | null; mail: string | null; userPrincipalName: string };

export type MicrosoftOptions = ProviderOptions & {
  /**
   * Who can log in: a tenant id, `"organizations"`, `"consumers"` (personal accounts) or `"common"` (everyone).
   * Default: `"common"`.
   */
  tenant?: string;
};

export const microsoft = ({ tenant = "common", ...options }: MicrosoftOptions): Provider =>
  oauth2({
    ...options,
    authorizationUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    scopes: options.scopes ?? ["openid", "profile", "email", "User.Read"],
    getProfile: async ({ accessToken }) => {
      const user = await requestResource<MicrosoftUser>("https://graph.microsoft.com/v1.0/me", accessToken);
      // No emailVerified: the administrators of a tenant can set any address.
      return { id: user.id, email: user.mail ?? user.userPrincipalName, name: user.displayName, raw: user };
    },
  });
