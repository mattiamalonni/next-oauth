# nica

[![CI](https://github.com/mattiamalonni/nica/actions/workflows/ci.yml/badge.svg)](https://github.com/mattiamalonni/nica/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/nica)](https://www.npmjs.com/package/nica)
[![license](https://img.shields.io/npm/l/nica)](./LICENSE)

Minimal OAuth login and encrypted sessions for any JavaScript server. No dependencies, no database, fully typed.

You choose the providers and decide what to do with a user who logs in. nica takes care of the rest: PKCE, state, token exchange, profiles, cookies and sessions.

```typescript
import { createNica, github, google } from "nica";

export const auth = createNica({
  baseUrl: process.env.APP_URL!,
  secret: process.env.AUTH_SECRET!,
  providers: {
    github: github({ clientId: process.env.GITHUB_ID!, clientSecret: process.env.GITHUB_SECRET! }),
    google: google({ clientId: process.env.GOOGLE_ID!, clientSecret: process.env.GOOGLE_SECRET! }),
  },
  onLogin: async ({ provider, profile }) => {
    const user = await db.findOrCreateUser(provider, profile);
    return { userId: user.id }; // stored in the session
  },
});
```

`auth.handler` is a function from a standard `Request` to a `Response`, so it works with Next.js, Hono, Express, Bun, Deno and most other servers.

## Packages

| Package                               | Use it for                                                                |
| ------------------------------------- | ------------------------------------------------------------------------- |
| [`nica`](./packages/nica)             | Any server                                                                |
| [`nica-next`](./packages/nica-next)   | Next.js: reads the session in Server Components, Server Actions and proxy |
| [`nica-react`](./packages/nica-react) | React apps with a `nica` server. Already included in `nica-next`          |

**Providers:** Discord, Facebook, GitHub, Google, LinkedIn, Microsoft, Slack, Twitch, X, and [any other OpenID Connect or OAuth 2.0 server](./packages/nica#other-providers).

## What it does not do

nica has no passwords, magic links or passkeys, and stores nothing on the server. If you need any of this, choose a larger library.

Sessions live in an encrypted cookie. To revoke them before they expire, connect them to your database with [one function](./packages/nica#blocking-users-and-revoking-sessions).

## Links

[Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md) · [MIT license](./LICENSE)
