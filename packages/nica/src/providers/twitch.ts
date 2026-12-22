import { requestResource } from "../http.js";
import { oauth2, type Provider, type ProviderOptions } from "./oauth2.js";

type TwitchUsers = { data: { id: string; login: string; display_name: string; profile_image_url: string; email?: string }[] };

export const twitch = (options: ProviderOptions): Provider =>
  oauth2({
    ...options,
    authorizationUrl: "https://id.twitch.tv/oauth2/authorize",
    tokenUrl: "https://id.twitch.tv/oauth2/token",
    scopes: options.scopes ?? ["user:read:email"],
    getProfile: async ({ accessToken }) => {
      const { data } = await requestResource<TwitchUsers>("https://api.twitch.tv/helix/users", accessToken, { "Client-Id": options.clientId });
      const user = data[0]!;
      return {
        id: user.id,
        email: user.email,
        // Twitch only returns verified addresses.
        emailVerified: user.email ? true : undefined,
        name: user.display_name,
        username: user.login,
        picture: user.profile_image_url,
        raw: user,
      };
    },
  });
