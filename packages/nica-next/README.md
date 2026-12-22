# nica-next

OAuth login and encrypted sessions for the Next.js App Router. No database, fully typed. Built on [`nica`](https://www.npmjs.com/package/nica).

## Installation

```bash
npm install nica-next
```

Requires Next.js 15 or 16 and React 19.

## Getting started

**1. Configure nica** in `lib/auth.ts`:

```typescript
import { createNica, github } from "nica-next";

export const auth = createNica({
  baseUrl: process.env.APP_URL!, // the URL users see, e.g. https://myapp.com
  secret: process.env.AUTH_SECRET!, // openssl rand -base64 32
  providers: {
    github: github({ clientId: process.env.GITHUB_ID!, clientSecret: process.env.GITHUB_SECRET! }),
  },
  onLogin: async ({ provider, profile }) => {
    const user = await db.findOrCreateUser(provider, profile);
    return { userId: user.id, name: user.name };
  },
});
```

**2. Add the routes** in `app/api/auth/[...nica]/route.ts`:

```typescript
import { auth } from "@/lib/auth";

export const { GET, POST } = auth.handlers;
```

**3. Register the callback URL** with the provider: `https://myapp.com/api/auth/callback/github`.

**4. Add the links.** Use `<a>`, not `<Link>`, which would start a login just by prefetching it.

```tsx
<a href="/api/auth/login/github?returnTo=/dashboard">Log in with GitHub</a>

<form action="/api/auth/logout" method="post">
  <button>Log out</button>
</form>
```

**5. Read the session** in Server Components, Server Actions and Route Handlers:

```tsx
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

export default async function Dashboard() {
  const session = await auth.getSession();
  if (!session) redirect("/login");
  return <p>Welcome {session.name}</p>;
}
```

All the [options](https://www.npmjs.com/package/nica#options), [providers](https://www.npmjs.com/package/nica#providers) and [error codes](https://www.npmjs.com/package/nica#errors) are those of `nica`. Import everything from `nica-next`.

> [!WARNING]
> In `onLogin`, identify users by `provider` and `profile.id`. Match an existing user by email only if `profile.emailVerified` is `true`.

## Client Components

Choose what the browser can see of a session, in `lib/auth.ts`:

```typescript
createNica({
  // ... after onLogin
  clientSession: ({ name }) => ({ name }),
});
```

Wrap your app in `app/layout.tsx`:

```tsx
import { SessionProvider } from "nica-next/client";
import { auth } from "@/lib/auth";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SessionProvider initialSession={await auth.getClientSession()}>{children}</SessionProvider>
      </body>
    </html>
  );
}
```

Then use the session anywhere:

```tsx
"use client";

import { useSession } from "nica-next/client";
import type { auth } from "@/lib/auth";

export function Header() {
  const { session, logout } = useSession<typeof auth>();
  if (!session) return <a href="/api/auth/login/github">Log in</a>;
  return <button onClick={logout}>Log out {session.name}</button>;
}
```

See the [other fields of `useSession`](https://www.npmjs.com/package/nica-react#usesession).

Reading cookies in the root layout makes every page dynamic. To keep static pages, leave out `initialSession`: the browser requests the session after loading the page.

## Changing the session

In Server Actions and Route Handlers:

```typescript
await auth.setSession({ userId, name: "New name" });
await auth.clearSession();
```

## Blocking users and linking accounts

Use [`validateSession`](https://www.npmjs.com/package/nica#blocking-users-and-revoking-sessions) and [`onLink`](https://www.npmjs.com/package/nica#linking-accounts). `validateSession` runs every time you read the session: to query the database only once for each page, wrap your function in [`cache`](https://react.dev/reference/react/cache) from React.

## Proxy

In `proxy.ts` (`middleware.ts` in Next.js 15), pass the request:

```typescript
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  if (!(await auth.getSession(request))) return NextResponse.redirect(new URL("/login", request.url));

  // Keeps active users logged in: extends sessions that are past half of their duration
  const response = NextResponse.next();
  const cookie = await auth.renewSessionCookie(request);
  if (cookie) response.cookies.set(cookie);
  return response;
}

export const config = { matcher: "/dashboard/:path*" };
```

Use it to redirect early, not as the only protection: check the session again where you read or change data.

## License

MIT
