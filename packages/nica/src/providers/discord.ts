import { requestResource } from "../http.js";
import { oauth2, type Provider, type ProviderOptions } from "./oauth2.js";

type DiscordUser = {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  email?: string | null;
  verified?: boolean;
};

export const discord = (options: ProviderOptions): Provider =>
  oauth2({
    ...options,
    authorizationUrl: "https://discord.com/api/oauth2/authorize",
    tokenUrl: "https://discord.com/api/oauth2/token",
    scopes: options.scopes ?? ["identify", "email"],
    getProfile: async ({ accessToken }) => {
      const user = await requestResource<DiscordUser>("https://discord.com/api/users/@me", accessToken);
      return {
        id: user.id,
        email: user.email,
        emailVerified: user.verified,
        name: user.global_name ?? user.username,
        username: user.username,
        picture: user.avatar && `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`,
        raw: user,
      };
    },
  });
