# nica

Minimal OAuth login and encrypted sessions for any JavaScript server. No dependencies, no database, fully typed.

With Next.js, use [`nica-next`](https://www.npmjs.com/package/nica-next). For the hooks of a React app, add [`nica-react`](https://www.npmjs.com/package/nica-react).

## Installation

```bash
npm install nica
```

Requires Node.js 22 or later, or another runtime with Web Crypto. The package is ESM; `require("nica")` works from Node.js 22.12.

## Getting started

**1. Configure nica.**

```typescript
// auth.ts
import { createNica, github } from "nica";

export const auth = createNica({
  baseUrl: process.env.APP_URL!, // the URL users see, e.g. https://myapp.com
  secret: process.env.AUTH_SECRET!, // openssl rand -base64 32
  providers: {
    github: github({ clientId: process.env.GITHUB_ID!, clientSecret: process.env.GITHUB_SECRET! }),
  },
  onLogin: async ({ provider, profile }) => {
    const user = await db.findOrCreateUser(provider, profile);
    return { userId: user.id };
  },
});
```

**2. Mount the handler** under `/api/auth`. With Hono, or any framework based on `Request`:

```typescript
app.all("/api/auth/*", (c) => auth.handler(c.req.raw));
```

With Express, or `node:http`:

```typescript
import { toNodeHandler } from "nica/node";

app.use("/api/auth", toNodeHandler(auth.handler));
```

**3. Register the callback URL** with the provider: `https://myapp.com/api/auth/callback/github`.

**4. Add the links.**

```html
<a href="/api/auth/login/github?returnTo=/dashboard">Log in with GitHub</a>

<form action="/api/auth/logout" method="post"><button>Log out</button></form>
```

**5. Read the session.** `getSession` accepts a `Request`, or the request of Express and Node.js.

```typescript
const session = await auth.getSession(request);
if (!session) return new Response("Unauthorized", { status: 401 });
session.userId;
```

## Routes

| Route                     | Description                                                                     |
| ------------------------- | ------------------------------------------------------------------------------- |
| `GET /login/:provider`    | Starts a login. `returnTo` is where to go afterwards: other origins are ignored |
| `GET /callback/:provider` | Completes a login. Only the provider uses it                                    |
| `POST /link/:provider`    | [Links an account](#linking-accounts) to the current user. Requires `onLink`    |
| `POST /logout`            | Deletes the session. Rejects requests from other sites                          |
| `GET /session`            | Returns the [client session](#client-session) as JSON, or `null`                |

## Options

| Option                 | Default          | Description                                                                             |
| ---------------------- | ---------------- | --------------------------------------------------------------------------------------- |
| `baseUrl`              | required         | Public URL of the app. With `https`, cookies are `Secure`                               |
| `secret`               | required         | At least 32 characters. For rotation, pass `[newSecret, oldSecret]`                     |
| `providers`            | required         | The keys are the names used in URLs                                                     |
| `onLogin`              | required         | See [below](#onlogin)                                                                   |
| `onLink`               |                  | See [below](#linking-accounts)                                                          |
| `validateSession`      |                  | See [below](#blocking-users-and-revoking-sessions)                                      |
| `basePath`             | `"/api/auth"`    | Where the handler is mounted                                                            |
| `clientSession`        |                  | See [below](#client-session)                                                            |
| `session.maxAge`       | 7 days           | Duration in seconds                                                                     |
| `session.cookieName`   | `"nica_session"` | With `https` it gets a `__Host-` or `__Secure-` prefix                                  |
| `session.cookieDomain` | current host     | Set it to share the session with subdomains                                             |
| `afterLogin`           | `"/"`            | Where to go after a login without `returnTo`                                            |
| `afterLogout`          | `"/"`            | Where to go after a logout                                                              |
| `errorPage`            | plain text       | Page that receives the [error code](#errors) of a failed login in the `error` parameter |
| `onError`              | `console.error`  | Called when a login fails                                                               |

### `onLogin`

Receives `{ provider, profile, tokens }` and the `Request`, and returns the data to store in the session. Return `null` to reject the login.

The session is a cookie, limited to 4 KB: store ids, not whole objects.

| `profile`       |                                                              |
| --------------- | ------------------------------------------------------------ |
| `id`            | Unique within the provider                                   |
| `email`         | Optional                                                     |
| `emailVerified` | `true`, `false`, or `undefined` if the provider does not say |
| `name`          | Optional display name                                        |
| `username`      | Optional                                                     |
| `picture`       | Optional avatar URL                                          |
| `raw`           | Original response                                            |

> [!WARNING]
> Identify users by `provider` and `profile.id`. Match an existing user by email only if `emailVerified` is `true`: otherwise, anyone who enters someone else's address on a provider can take over their account.

`tokens` contains `accessToken`, `refreshToken`, `idToken`, `expiresAt` and `raw`. If you call the provider's API later, store them in your database and renew them with `auth.oauth.refreshTokens("google", refreshToken)`.

### Client session

The session is encrypted, and the browser cannot see its content. To make some of it available to the frontend, choose what:

```typescript
createNica({
  // ...
  onLogin: async () => ({ userId: "1", name: "Ada", internalFlag: true }),
  clientSession: ({ userId, name }) => ({ userId, name }),
});
```

Declare `clientSession`, `validateSession` and `onLink` after `onLogin`, or TypeScript cannot infer the type of the session.

### Renewing a session

A session lasts `session.maxAge` from the login. To keep active users logged in, extend it when they visit your site:

```typescript
const cookie = await auth.renewSessionCookie(request); // null in the first half of the duration
if (cookie) response.headers.append("Set-Cookie", serializeCookie(cookie));
```

The `/session` route does it on its own, so apps with `nica-react` need nothing else.

### Blocking users and revoking sessions

Sessions are not stored on the server, so by default they are valid until they expire. To end them earlier, check them against your database with `validateSession`, which nica calls every time it reads a session:

```typescript
validateSession: async ({ userId, iat }) => {
  const user = await db.getUser(userId);
  return user !== null && !user.isBlocked && iat >= user.sessionsValidFrom;
},
```

`iat` is the time of the login, in seconds, and renewals do not change it. To log a user out of all devices, set `sessionsValidFrom` to the current time.

### Linking accounts

To let users add other providers to their account, write `onLink`. It works like `onLogin`, but also receives the current session. Return `false` to refuse the account.

```typescript
onLink: async ({ provider, profile }, session) => {
  const owner = await db.findUser(provider, profile.id);
  if (owner) return owner.id === session.userId;
  await db.linkAccount(session.userId, provider, profile.id);
  return true;
},
```

Then add a form to a page for users who are logged in:

```html
<form action="/api/auth/link/google?returnTo=/settings" method="post"><button>Connect Google</button></form>
```

If it fails, the user goes back to `returnTo`, with the [error code](#errors) in the `error` parameter; or to `errorPage`, if they are no longer logged in. If your site has a `form-action` Content Security Policy, allow the domain of the provider.

### Changing a session

Outside of a login, for example when a user changes their name, create the cookie yourself:

```typescript
import { serializeCookie } from "nica";

response.headers.append("Set-Cookie", serializeCookie(await auth.createSessionCookie({ userId, name })));
```

`auth.clearSessionCookie()` creates the cookie that deletes the session.

## Providers

All providers accept `clientId`, `clientSecret`, `scopes` (replaces the default ones) and `authorizationParams` (extra parameters for the login page, e.g. `{ prompt: "select_account" }`).

| Provider    | `emailVerified` | Notes                                                                                     |
| ----------- | --------------- | ----------------------------------------------------------------------------------------- |
| `discord`   | yes             |                                                                                           |
| `facebook`  | no              |                                                                                           |
| `github`    | yes             |                                                                                           |
| `google`    | yes             | For a refresh token: `authorizationParams: { access_type: "offline", prompt: "consent" }` |
| `linkedin`  | yes             | Add the "Sign In with LinkedIn using OpenID Connect" product to your app                  |
| `microsoft` | no              | `tenant` restricts who can log in. Default: any account                                   |
| `slack`     | yes             |                                                                                           |
| `twitch`    | yes             |                                                                                           |
| `x`         | no email        | For a refresh token, add the `offline.access` scope                                       |

### Other providers

With OpenID Connect (Auth0, Okta, Keycloak, Authentik, ...) you only need the issuer:

```typescript
import { oidc } from "nica";

oidc({ issuer: "https://auth.mycompany.com/realms/main", clientId, clientSecret });
```

With plain OAuth 2.0, describe the endpoints and how to get the profile:

```typescript
import { oauth2 } from "nica";

oauth2({
  clientId,
  clientSecret,
  authorizationUrl: "https://acme.com/oauth/authorize",
  tokenUrl: "https://acme.com/oauth/token",
  scopes: ["profile"],
  getProfile: async ({ accessToken }) => {
    const response = await fetch("https://acme.com/api/me", { headers: { Authorization: `Bearer ${accessToken}` } });
    const user = await response.json();
    return { id: user.id, email: user.mail, name: user.fullName, raw: user };
  },
});
```

## Errors

A failed login produces a `NicaError`, with `code`, `provider` and `cause`. It goes to `onError`, and its code to `errorPage`.

| Code                     | Meaning                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------ |
| `access_denied`          | The user cancelled                                                                   |
| `login_expired`          | More than 10 minutes passed, or the login started in another browser                 |
| `login_rejected`         | `onLogin` returned `null`                                                            |
| `login_required`         | An account can be linked only by a user who is logged in, and stays so until the end |
| `link_rejected`          | `onLink` returned `false`                                                            |
| `invalid_state`          | The callback belongs to another login: possible CSRF                                 |
| `authorization_failed`   | The provider refused the login                                                       |
| `token_request_failed`   | The provider rejected the token request, or is down                                  |
| `profile_request_failed` | The profile could not be fetched                                                     |
| `session_too_large`      | The session does not fit in a cookie                                                 |

Errors thrown by `onLogin` are not caught: your framework handles them like any other. `createNica` throws `invalid_config` when an option is missing.

## Only the OAuth flow

If you manage cookies and sessions on your own, use the client that nica is built on:

```typescript
import { createOAuthClient, github } from "nica";

const oauth = createOAuthClient({ github: github({ clientId, clientSecret }) });

// Redirect to `url`, and store `state` and `codeVerifier` where only this browser can return them
const { url, state, codeVerifier } = await oauth.authorize("github", { redirectUri });

// In the callback. It throws if the state does not match
const { profile, tokens } = await oauth.callback("github", { params: requestUrl.searchParams, redirectUri, state, codeVerifier });
```

## Security

- Logins use a random `state` and, where the provider supports it, PKCE with S256. Both are tied to the browser by an encrypted cookie that expires after 10 minutes.
- Cookies are encrypted with AES-256-GCM. The key derives from the secret with HKDF, and is different for sessions and logins.
- Cookies are `HttpOnly`, `SameSite=Lax` and, with `https`, `Secure` with a `__Host-` prefix.
- `SameSite=Lax` stops other sites from sending authenticated `POST` requests, but not `GET`: never change data in a `GET` route.
- A stolen cookie is valid until it expires, unless you [revoke it](#blocking-users-and-revoking-sessions).
- `POST` routes reject requests from other sites, so they cannot log users out or link accounts to them.

## License

MIT
