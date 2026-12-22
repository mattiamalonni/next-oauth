import { requestResource } from "../http.js";
import { oauth2, type Provider, type ProviderOptions } from "./oauth2.js";

type XUser = { data: { id: string; name: string; username: string; profile_image_url?: string } };

/** X, formerly Twitter. It does not return an email. */
export const x = (options: ProviderOptions): Provider =>
  oauth2({
    ...options,
    authorizationUrl: "https://x.com/i/oauth2/authorize",
    tokenUrl: "https://api.x.com/2/oauth2/token",
    tokenAuthMethod: "client_secret_basic",
    scopes: options.scopes ?? ["tweet.read", "users.read"],
    getProfile: async ({ accessToken }) => {
      const { data: user } = await requestResource<XUser>("https://api.x.com/2/users/me?user.fields=profile_image_url", accessToken);
      return { id: user.id, name: user.name, username: user.username, picture: user.profile_image_url, raw: user };
    },
  });
