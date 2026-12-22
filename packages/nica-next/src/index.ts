import { cookies } from "next/headers";
import {
  type Cookie,
  type CookieSource,
  createNica as createCoreNica,
  type Nica as CoreNica,
  type NicaConfig,
  type Providers,
  type Session,
} from "nica";

export * from "nica";

type RouteHandler = (request: Request) => Promise<Response>;

export type Nica<Data extends object = Record<string, unknown>, ClientData extends object = object, Name extends string = string> = {
  /** Export them from `app/api/auth/[...nica]/route.ts`. */
  handlers: { GET: RouteHandler; POST: RouteHandler };
  /** Returns the current session, or `null`. In `proxy.ts`, pass the request. */
  getSession: (source?: CookieSource) => Promise<Session<Data> | null>;
  /** Returns what the browser can see of the current session. Pass it to `<SessionProvider initialSession>`. */
  getClientSession: (source?: CookieSource) => Promise<ClientData | null>;
  /** Replaces the current session. Only in Server Actions and Route Handlers. */
  setSession: (data: Data) => Promise<void>;
  /**
   * Extends the session of a request that is past half of its duration, by returning a new cookie for it. Otherwise
   * returns `null`. Use it in `proxy.ts`, where the cookie can be set on the response.
   */
  renewSessionCookie: (source: CookieSource) => Promise<Cookie | null>;
  /** Deletes the current session. Only in Server Actions and Route Handlers. */
  clearSession: () => Promise<void>;
  /** The underlying OAuth client, e.g. to refresh tokens. */
  oauth: CoreNica<Data, ClientData, Name>["oauth"];
};

export function createNica<Data extends object, ClientData extends object, const P extends Providers>(
  config: NicaConfig<Data, ClientData, P>,
): Nica<Data, ClientData, Extract<keyof P, string>> {
  // Created at the first use, because `next build` loads this module, often where the environment variables are not set.
  let instance: CoreNica<Data, ClientData, Extract<keyof P, string>> | undefined;
  const nica = () => (instance ??= createCoreNica(config));

  // Called before nica(): during the build, cookies() is what tells Next.js that a page is dynamic.
  const orCurrentCookies = async (source?: CookieSource): Promise<CookieSource> => source ?? { cookies: await cookies() };

  const handler: RouteHandler = async (request) => nica().handler(request);

  return {
    handlers: { GET: handler, POST: handler },
    getSession: async (source) => {
      const resolved = await orCurrentCookies(source);
      return nica().getSession(resolved);
    },
    getClientSession: async (source) => {
      const resolved = await orCurrentCookies(source);
      return nica().getClientSession(resolved);
    },
    setSession: async (data) => {
      const store = await cookies();
      store.set(await nica().createSessionCookie(data));
    },
    renewSessionCookie: async (source) => nica().renewSessionCookie(source),
    clearSession: async () => {
      const store = await cookies();
      store.set(nica().clearSessionCookie());
    },
    get oauth() {
      return nica().oauth;
    },
  };
}
