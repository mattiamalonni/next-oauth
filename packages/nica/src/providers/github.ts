import { requestResource } from "../http.js";
import { oauth2, type Provider, type ProviderOptions } from "./oauth2.js";

type GitHubUser = { id: number; login: string; name: string | null; email: string | null; avatar_url: string };
type GitHubEmail = { email: string; primary: boolean; verified: boolean };

/** Works with both OAuth Apps and GitHub Apps. */
export const github = (options: ProviderOptions): Provider =>
  oauth2({
    ...options,
    authorizationUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    scopes: options.scopes ?? ["user:email"],
    getProfile: async ({ accessToken }) => {
      const [user, emails] = await Promise.all([
        requestResource<GitHubUser>("https://api.github.com/user", accessToken),
        // The user only includes the public email, and does not say if it is verified. This request fails without the
        // "user:email" scope, which custom scopes may leave out: then the email is simply less complete.
        requestResource<GitHubEmail[]>("https://api.github.com/user/emails", accessToken).catch(() => []),
      ]);
      const email = emails.find(({ email, primary }) => (user.email ? email === user.email : primary));
      return {
        id: user.id,
        email: user.email ?? email?.email,
        emailVerified: email?.verified,
        name: user.name,
        username: user.login,
        picture: user.avatar_url,
        raw: { ...user, emails },
      };
    },
  });
