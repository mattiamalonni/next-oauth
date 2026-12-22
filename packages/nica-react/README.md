# nica-react

React hooks for the sessions of [`nica`](https://www.npmjs.com/package/nica). With Next.js, use [`nica-next`](https://www.npmjs.com/package/nica-next), which already includes them.

## Installation

```bash
npm install nica-react
```

Requires React 18 or 19, and a server with `nica` where [`clientSession`](https://www.npmjs.com/package/nica#client-session) is configured.

## Usage

Wrap your app:

```tsx
import { SessionProvider } from "nica-react";

export function App() {
  return (
    <SessionProvider>
      <Header />
    </SessionProvider>
  );
}
```

Use the session in any component:

```tsx
import { useSession } from "nica-react";
import type { auth } from "../server/auth";

export function Header() {
  const { session, isLoading, logout } = useSession<typeof auth>();

  if (isLoading) return null;
  if (!session) return <a href="/api/auth/login/github">Log in</a>;
  return (
    <p>
      {session.name} <button onClick={logout}>Log out</button>
    </p>
  );
}
```

The type comes from the `auth` object of your server. If you cannot import it, describe the session: `useSession<{ name: string }>()`.

## API

### `<SessionProvider>`

| Prop             | Default       | Description                                                                                     |
| ---------------- | ------------- | ----------------------------------------------------------------------------------------------- |
| `basePath`       | `"/api/auth"` | Where the nica handler is mounted                                                               |
| `initialSession` |               | The session, if you already know it, or `null` for no session. It avoids the request on startup |

### `useSession()`

| Field       | Description                                                              |
| ----------- | ------------------------------------------------------------------------ |
| `session`   | What `clientSession` returns, or `null`                                  |
| `isLoading` | `true` until the session is known                                        |
| `error`     | Why the last request failed, or `null`                                   |
| `refresh()` | Requests the session again. It never rejects: failures end up in `error` |
| `logout()`  | Logs the user out. It rejects if the request fails                       |

## Active users stay logged in

When the app loads, or calls `refresh()`, nica extends sessions that are past half of their duration.

## Development with Vite

The app and the server must share an origin, or cookies do not work. Proxy the API, and set the `baseUrl` of nica to the URL of Vite, `http://localhost:5173`:

```typescript
// vite.config.ts
export default defineConfig({
  server: { proxy: { "/api": "http://localhost:3000" } },
});
```

## License

MIT
