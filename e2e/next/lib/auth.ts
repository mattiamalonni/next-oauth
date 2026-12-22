import { createNica, oidc } from "nica-next";

export const auth = createNica({
  baseUrl: process.env.APP_URL!,
  secret: process.env.AUTH_SECRET!,
  providers: { idp: oidc({ issuer: process.env.IDP_URL!, clientId: "id", clientSecret: "secret" }) },
  session: { maxAge: Number(process.env.SESSION_MAX_AGE) },
  errorPage: "/login",
  onLogin: async ({ profile }) => ({ userId: `private-${profile.id}`, name: profile.name ?? "?" }),
  onLink: ({ profile }, session) => session.userId === `private-${profile.id}`,
  validateSession: ({ name }) => name !== "Blocked",
  clientSession: ({ name }) => ({ name }),
});
