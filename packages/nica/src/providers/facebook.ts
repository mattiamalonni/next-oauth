import { requestResource } from "../http.js";
import { oauth2, type Provider, type ProviderOptions } from "./oauth2.js";

type FacebookUser = { id: string; name?: string; email?: string; picture?: { data?: { url?: string } } };

export const facebook = (options: ProviderOptions): Provider =>
  oauth2({
    ...options,
    authorizationUrl: "https://www.facebook.com/v25.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v25.0/oauth/access_token",
    scopes: options.scopes ?? ["email", "public_profile"],
    pkce: false,
    getProfile: async ({ accessToken }) => {
      const user = await requestResource<FacebookUser>("https://graph.facebook.com/v25.0/me?fields=id,name,email,picture", accessToken);
      return { id: user.id, email: user.email, name: user.name, picture: user.picture?.data?.url, raw: user };
    },
  });
