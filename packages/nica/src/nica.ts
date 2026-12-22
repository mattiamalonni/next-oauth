import { type Cookie, type CookieSource, parseCookies, readCookie, serializeCookie } from "./cookies.js";
import { now, type Sealed, seal, sha256, unseal } from "./crypto.js";
import { NicaError } from "./errors.js";
import { createOAuthClient, type Login, type OAuthClient, type Providers } from "./oauth.js";

export type Session<Data extends object = Record<string, unknown>> = Sealed<Data>;

export type NicaConfig<Data extends object, ClientData extends object = object, P extends Providers = Providers> = {
  /** Public URL of the app, e.g. `https://myapp.com`. */
  baseUrl: string;
  /** Where `handler` is mounted. Default: `"/api/auth"`. */
  basePath?: string;
  /**
   * Encrypts the cookies. At least 32 characters: generate it with `openssl rand -base64 32`.
   * To rotate it, pass a list: the first secret encrypts, all of them decrypt.
   */
  secret: string | string[];
  /** The key of each provider is the name used in URLs. */
  providers: P;
  /** Called after each login. Returns the data to store in the session, or `null` to reject the login. */
  onLogin: (login: Login<Extract<keyof P, string>>, request: Request) => Data | null | Promise<Data | null>;
  /**
   * Called when a user who is already logged in links another account, through `POST /link/:provider`. Returns `true` if
   * the account is now linked, or `false` to refuse it, e.g. because it belongs to another user. The session does not
   * change. Without this function, the route does not exist.
   *
   * Declare this and the next functions after `onLogin`, or TypeScript cannot infer the type of the session.
   */
  onLink?: (login: Login<Extract<keyof P, string>>, session: Session<Data>, request: Request) => boolean | Promise<boolean>;
  /**
   * Called every time a session is read. Returns `false` to treat the user as logged out, e.g. because they are blocked.
   * Default: a session is valid until it expires.
   */
  validateSession?: (session: Session<Data>) => boolean | Promise<boolean>;
  /** What the browser can see of a session, through `getClientSession()` and the `/session` route. */
  clientSession?: (session: Session<Data>) => ClientData;
  session?: {
    /** Seconds since the login, or since the last renewal. Default: 7 days. */
    maxAge?: number;
    /** Default: `"nica_session"`. On https, it gets a `__Host-` or `__Secure-` prefix. */
    cookieName?: string;
    /** Set it to share the session with subdomains. Default: the current host only. */
    cookieDomain?: string;
  };
  /** Where to go after a login that did not specify `returnTo`. Default: `"/"`. */
  afterLogin?: string;
  /** Default: `"/"`. */
  afterLogout?: string;
  /** Page that shows login errors. It receives the error code in the `error` parameter. Default: a plain text response. */
  errorPage?: string;
  /** Called when a login fails. Default: `console.error`. */
  onError?: (error: NicaError, request: Request) => void | Promise<void>;
};

export type Nica<Data extends object = Record<string, unknown>, ClientData extends object = object, Name extends string = string> = {
  /**
   * Handles the routes under `basePath`:
   *
   * - `GET /login/:provider?returnTo=/path`
   * - `GET /callback/:provider`
   * - `POST /link/:provider?returnTo=/path`
   * - `POST /logout`
   * - `GET /session`
   */
  handler: (request: Request) => Promise<Response>;
  /** Returns the session of a request, or `null` if it is missing, expired or rejected by `validateSession`. */
  getSession: (source: CookieSource) => Promise<Session<Data> | null>;
  /** Like `getSession`, but returns only what `clientSession` lets the browser see. */
  getClientSession: (source: CookieSource) => Promise<ClientData | null>;
  /** Creates the cookie of a new session. Send it with `serializeCookie`. */
  createSessionCookie: (data: Data) => Promise<Cookie>;
  /**
   * Extends a session that is past half of its duration, by returning a new cookie for it. Otherwise returns `null`.
   * The `/session` route does it on its own.
   */
  renewSessionCookie: (source: CookieSource) => Promise<Cookie | null>;
  /** Creates the cookie that deletes the session. */
  clearSessionCookie: () => Cookie;
  /** The underlying OAuth client, e.g. to refresh tokens. */
  oauth: OAuthClient<Name>;
};

type PendingLogin = {
  provider: string;
  state: string;
  codeVerifier: string;
  returnTo?: string;
  /** Only when linking an account: the fingerprint of the session that started it. */
  linkTo?: string;
};

/** A malformed name is returned as it is: no provider has it. */
function decodeName(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const WEEK = 60 * 60 * 24 * 7;
const LOGIN_MAX_AGE = 60 * 10;
const MAX_PENDING_LOGINS = 5;
const MAX_COOKIE_SIZE = 4096;
const MAX_RETURN_TO_LENGTH = 2000;

function parseBaseUrl(baseUrl: string): URL {
  if (!URL.canParse(baseUrl) || !/^https?:$/.test(new URL(baseUrl).protocol)) {
    throw new NicaError("invalid_config", `"baseUrl" must be a full URL, like "https://myapp.com". Received: ${JSON.stringify(baseUrl)}`);
  }
  return new URL(baseUrl);
}

export function createNica<Data extends object, ClientData extends object, const P extends Providers>(
  config: NicaConfig<Data, ClientData, P>,
): Nica<Data, ClientData, Extract<keyof P, string>> {
  type Name = Extract<keyof P, string>;

  const {
    onLogin,
    onLink,
    validateSession,
    clientSession,
    afterLogin = "/",
    afterLogout = "/",
    errorPage,
    onError = (error) => console.error(error),
  } = config;
  const { maxAge = WEEK, cookieName = "nica_session", cookieDomain } = config.session ?? {};

  const baseUrl = parseBaseUrl(config.baseUrl);
  const basePath = `/${(config.basePath ?? "/api/auth").replace(/^\/+|\/+$/g, "")}`;
  const callbackUrl = `${baseUrl.href.replace(/\/+$/, "")}${basePath}/callback`;

  const secrets = [config.secret].flat();
  if (secrets.length === 0 || secrets.some((secret) => !secret || secret.length < 32)) {
    throw new NicaError("invalid_config", '"secret" must be at least 32 characters long. Generate it with: openssl rand -base64 32');
  }
  const currentSecret = secrets[0]!;

  const oauth = createOAuthClient(config.providers);

  /* --------------------------------- Cookies -------------------------------- */

  const secure = baseUrl.protocol === "https:";

  // With these prefixes, browsers refuse cookies planted by a subdomain or by a plain http page.
  const createCookie = (name: string, value: string, age: number, domain?: string): Cookie => ({
    name: `${secure ? (domain ? "__Secure-" : "__Host-") : ""}${name}`,
    value,
    maxAge: age,
    path: "/",
    domain,
    httpOnly: true,
    secure,
    // Not "strict": the browser would withhold the login cookie when coming back from the provider.
    sameSite: "lax",
  });

  const clearSessionCookie = () => createCookie(cookieName, "", 0, cookieDomain);

  // One cookie for each login in progress, so that logins started in several tabs do not interfere.
  const loginCookiePrefix = createCookie("nica_login_", "", 0).name;
  const createLoginCookie = (state: string, value: string, age: number) => createCookie(`nica_login_${state.slice(0, 8)}`, value, age);

  /* --------------------------------- Session -------------------------------- */

  const sealSession = async (data: Data, iat?: number): Promise<Cookie> => {
    const cookie = createCookie(cookieName, await seal(data, currentSecret, "session", maxAge, iat), maxAge, cookieDomain);
    const size = cookie.name.length + cookie.value.length;
    if (size > MAX_COOKIE_SIZE) {
      // Browsers drop larger cookies without any error: the login would seem to work, but leave no session.
      throw new NicaError("session_too_large", `The session takes ${size} bytes, over the ${MAX_COOKIE_SIZE} allowed in a cookie. Store less data.`);
    }
    return cookie;
  };

  const createSessionCookie = (data: Data) => sealSession(data);

  const openSession = async (source: CookieSource): Promise<Session<Data> | null> => {
    const value = readCookie(source, clearSessionCookie().name);
    return value ? unseal<Data>(value, secrets, "session") : null;
  };

  const isValid = async (session: Session<Data>): Promise<boolean> => !validateSession || validateSession(session);

  const getSession = async (source: CookieSource): Promise<Session<Data> | null> => {
    const session = await openSession(source);
    return session && (await isValid(session)) ? session : null;
  };

  const renewSessionCookie = async (source: CookieSource): Promise<Cookie | null> => {
    const session = await openSession(source);
    // Validates last, because it usually queries a database.
    if (!session || session.exp - now() > maxAge / 2 || !(await isValid(session))) return null;
    // iat is still the time of the login: apps compare it with a date to revoke older sessions, and a renewal must not
    // let one escape.
    return sealSession(session, session.iat);
  };

  const getClientSession = async (source: CookieSource): Promise<ClientData | null> => {
    if (!clientSession) {
      throw new NicaError("invalid_config", 'Set the "clientSession" option to choose what the browser can see of a session');
    }
    const session = await getSession(source);
    return session && clientSession(session);
  };

  /* --------------------------------- Routes --------------------------------- */

  const respond = (
    body: string | null,
    status: number,
    { headers = {}, cookies = [] }: { headers?: Record<string, string>; cookies?: Cookie[] } = {},
  ) => {
    const response = new Response(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
    for (const cookie of cookies) response.headers.append("Set-Cookie", serializeCookie(cookie));
    return response;
  };

  // 303, so that the browser always follows with a GET.
  const redirect = (location: string, cookies?: Cookie[]) => respond(null, 303, { headers: { Location: new URL(location, baseUrl).href }, cookies });

  /** Only same-origin URLs: anything else would let an attacker use the login to redirect users to their own site. */
  const parseReturnTo = (value: string | null): string | undefined => {
    // A very long URL would not fit in the login cookie, and the login would fail.
    if (!value || value.length > MAX_RETURN_TO_LENGTH || !URL.canParse(value, baseUrl)) return undefined;
    const url = new URL(value, baseUrl);
    return url.origin === baseUrl.origin ? url.href : undefined;
  };

  /** Stops other sites from sending a POST on behalf of the user. */
  const isSameOrigin = (request: Request): boolean => {
    const site = request.headers.get("sec-fetch-site");
    if (site) return site === "same-origin" || site === "none";
    // Only for old browsers, because Origin is "null" even in same-origin forms if the page has a "no-referrer" policy.
    const origin = request.headers.get("origin");
    return !origin || origin === baseUrl.origin;
  };

  /** Identifies a session, even after it is renewed. */
  const fingerprint = ({ exp: _, ...session }: Session<Data>): Promise<string> => sha256(JSON.stringify(session));

  const redirectUri = (provider: string) => `${callbackUrl}/${encodeURIComponent(provider)}`;

  const start = async (provider: string, request: Request, returnTo?: string, linkTo?: string): Promise<Response> => {
    const { url, state, codeVerifier } = await oauth.authorize(provider, { redirectUri: redirectUri(provider) });
    const pending: PendingLogin = { provider, state, codeVerifier, returnTo, linkTo };
    const cookie = createLoginCookie(state, await seal(pending, currentSecret, "login", LOGIN_MAX_AGE), LOGIN_MAX_AGE);

    // Deletes the oldest logins never completed, before they make the requests too large for the server.
    const abandoned = parseCookies(request.headers.get("cookie"))
      .filter(([name]) => name.startsWith(loginCookiePrefix))
      .slice(0, 1 - MAX_PENDING_LOGINS)
      .map(([name]) => ({ ...cookie, name, value: "", maxAge: 0 }));
    return redirect(url, [cookie, ...abandoned]);
  };

  const login = async (provider: string, params: URLSearchParams, request: Request): Promise<Response> => {
    try {
      return await start(provider, request, parseReturnTo(params.get("returnTo")));
    } catch (error) {
      return fail(error, request, errorPage);
    }
  };

  const link = async (provider: string, params: URLSearchParams, request: Request): Promise<Response> => {
    const returnTo = parseReturnTo(params.get("returnTo"));
    try {
      const session = await getSession({ headers: request.headers });
      if (!session) throw new NicaError("login_required", "Log in before linking an account", { provider });
      return await start(provider, request, returnTo, await fingerprint(session));
    } catch (error) {
      return fail(error, request, returnTo ?? errorPage);
    }
  };

  const completeLogin = async (result: Login<Name>, request: Request): Promise<Cookie> => {
    const data = await onLogin(result, request);
    if (!data) throw new NicaError("login_rejected", "onLogin rejected the login", { provider: result.provider });
    return createSessionCookie(data);
  };

  const completeLink = async (result: Login<Name>, linkTo: string, request: Request): Promise<void> => {
    const { provider } = result;
    // The user may have logged out in the meantime, and someone else may have logged in.
    const session = await getSession({ headers: request.headers });
    if (!session || (await fingerprint(session)) !== linkTo) {
      throw new NicaError("login_required", "The session changed while the account was being linked", { provider });
    }
    if (!(await onLink?.(result, session, request))) throw new NicaError("link_rejected", "onLink refused the account", { provider });
  };

  const callback = async (provider: string, params: URLSearchParams, request: Request): Promise<Response> => {
    const clearedCookie = createLoginCookie(params.get("state") ?? "", "", 0);
    const value = readCookie({ headers: request.headers }, clearedCookie.name);
    const pending = value ? await unseal<PendingLogin>(value, secrets, "login") : null;
    try {
      if (!pending) throw new NicaError("login_expired", "The login was not started in this browser, or it was started too long ago", { provider });
      if (pending.provider !== provider) {
        throw new NicaError("invalid_state", `The login was started with provider "${pending.provider}", not "${provider}"`, { provider });
      }

      const { state, codeVerifier, linkTo, returnTo = afterLogin } = pending;
      const result = await oauth.callback(provider, { params, redirectUri: redirectUri(provider), state, codeVerifier });
      if (linkTo) {
        await completeLink(result, linkTo, request);
        return redirect(returnTo, [clearedCookie]);
      }
      return redirect(returnTo, [await completeLogin(result, request), clearedCookie]);
    } catch (error) {
      return fail(error, request, (pending?.linkTo && pending.returnTo) || errorPage, [clearedCookie]);
    }
  };

  const logout = (request: Request): Response => {
    const cookies = [clearSessionCookie()];
    const isFetch = request.headers.get("accept")?.includes("application/json");
    return isFetch ? respond(null, 204, { cookies }) : redirect(afterLogout, cookies);
  };

  /** Sends the user to `page`, or to the error page if they have to log in. */
  const fail = async (error: unknown, request: Request, page: string | undefined, cookies?: Cookie[]): Promise<Response> => {
    // Errors thrown by the functions of the app are bugs or outages: they belong to its framework.
    if (!(error instanceof NicaError)) throw error;
    if (error.code === "unknown_provider") return respond("Not found", 404);

    await onError(error, request);
    const destination = error.code === "login_required" ? errorPage : page;
    if (!destination) return respond(`Login failed: ${error.code}`, 400, { cookies });
    const url = new URL(destination, baseUrl);
    url.searchParams.set("error", error.code);
    return redirect(url.href, cookies);
  };

  const handler = async (request: Request): Promise<Response> => {
    const { pathname, searchParams } = new URL(request.url);
    // Not anchored to the start, because frameworks and proxies may add or remove a prefix.
    const index = pathname.lastIndexOf(`${basePath}/`);
    const [action, segment, ...rest] = index === -1 ? [] : pathname.slice(index + basePath.length + 1).split("/");
    const route = rest.length === 0 ? `${request.method} /${action}${segment ? "/:provider" : ""}` : undefined;

    if (route === "GET /session") {
      const source = { headers: request.headers };
      const body = JSON.stringify(await getClientSession(source));
      const cookie = await renewSessionCookie(source);
      return respond(body, 200, { headers: { "Content-Type": "application/json" }, cookies: cookie ? [cookie] : [] });
    }
    if (request.method === "POST" && !isSameOrigin(request)) return respond("Forbidden", 403);
    if (route === "POST /logout") return logout(request);
    if (route === "GET /login/:provider") return login(decodeName(segment!), searchParams, request);
    if (route === "GET /callback/:provider") return callback(decodeName(segment!), searchParams, request);
    if (route === "POST /link/:provider" && onLink) return link(decodeName(segment!), searchParams, request);
    return respond("Not found", 404);
  };

  return { handler, getSession, getClientSession, createSessionCookie, renewSessionCookie, clearSessionCookie, oauth };
}
