"use client";

import { createContext, type ReactElement, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

/** Matches the `auth` object of `nica` and `nica-next`, without depending on them. */
type AuthLike = { getClientSession: (...args: never[]) => Promise<object | null> };

/** The session that `clientSession` returns, or the type itself when it is not an `auth` object. */
type ClientSessionOf<T> = T extends AuthLike ? NonNullable<Awaited<ReturnType<T["getClientSession"]>>> : T;

type State = {
  session: object | null;
  isLoading: boolean;
  error: Error | null;
};

type ContextValue = State & {
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
};

export type UseSessionResult<T> = {
  /** What `clientSession` returns, or `null` if the user is not logged in (or `isLoading` is `true`). */
  session: ClientSessionOf<T> | null;
  /** `true` until the session is known. Always `false` with an `initialSession`. */
  isLoading: boolean;
  /** Why the last request of the session failed. */
  error: Error | null;
  /** Requests the session again. It never rejects: failures are reported in `error`. */
  refresh: () => Promise<void>;
  /** Logs the user out. It rejects if the request fails. */
  logout: () => Promise<void>;
};

export type SessionProviderProps = {
  /** The session, if already known: it avoids the first request. `null` means that the user is not logged in. */
  initialSession?: object | null;
  /** The `basePath` of nica. Default: `"/api/auth"`. */
  basePath?: string;
  children?: ReactNode;
};

const SessionContext = createContext<ContextValue | null>(null);

async function request(url: string, method: "GET" | "POST"): Promise<Response> {
  const response = await fetch(url, { method, headers: { Accept: "application/json" }, credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error(`${method} ${url} responded with HTTP ${response.status}`);
  return response;
}

export function SessionProvider({ initialSession, basePath = "/api/auth", children }: SessionProviderProps): ReactElement {
  const [state, setState] = useState<State>({ session: initialSession ?? null, isLoading: initialSession === undefined, error: null });

  // Follow the server when it renders again with a new session, e.g. after router.refresh() in Next.js.
  const [previousInitialSession, setPreviousInitialSession] = useState(initialSession);
  if (initialSession !== previousInitialSession) {
    setPreviousInitialSession(initialSession);
    if (initialSession !== undefined) setState({ session: initialSession, isLoading: false, error: null });
  }

  // Responses made obsolete by a more recent operation are ignored.
  const latest = useRef(0);

  const pending = useRef<Promise<void>>(Promise.resolve());

  const load = useCallback(async () => {
    const id = ++latest.current;
    let next: State;
    try {
      const response = await request(`${basePath}/session`, "GET");
      next = { session: (await response.json()) as object | null, isLoading: false, error: null };
    } catch (error) {
      next = { session: null, isLoading: false, error: error instanceof Error ? error : new Error(String(error)) };
    }
    if (id === latest.current) setState(next);
  }, [basePath]);

  const refresh = useCallback(() => (pending.current = load()), [load]);

  const logout = useCallback(async () => {
    // A request of the session can renew its cookie: if it ended after the logout, it would log the user in again.
    await pending.current;
    await request(`${basePath}/logout`, "POST");
    latest.current++;
    setState({ session: null, isLoading: false, error: null });
  }, [basePath]);

  const isKnown = initialSession !== undefined;
  useEffect(() => {
    if (!isKnown) void refresh();
  }, [isKnown, refresh]);

  const value = useMemo(() => ({ ...state, refresh, logout }), [state, refresh, logout]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/**
 * Returns the current session. Pass the type of your `auth` object to get its type:
 *
 * ```ts
 * import type { auth } from "./auth";
 * const { session } = useSession<typeof auth>();
 * ```
 */
export function useSession<T extends object = Record<string, unknown>>(): UseSessionResult<T> {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession() must be called inside <SessionProvider>");
  return value as UseSessionResult<T>;
}
