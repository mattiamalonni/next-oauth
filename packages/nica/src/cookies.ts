export type Cookie = {
  name: string;
  value: string;
  /** Seconds. `0` deletes the cookie. */
  maxAge: number;
  path: string;
  domain?: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax";
};

/** Anything cookies can be read from: a `Request`, a Node.js `IncomingMessage`, a `NextRequest`, ... */
export type CookieSource =
  { headers: Headers | Record<string, string | string[] | undefined> } | { cookies: { get: (name: string) => { value: string } | undefined } };

/** Parses a `Cookie` header. Browsers list first the cookies that were created first. */
export function parseCookies(header: string | null | undefined): [name: string, value: string][] {
  return (header ?? "").split(";").flatMap((pair): [string, string][] => {
    const separator = pair.indexOf("=");
    return separator === -1 ? [] : [[pair.slice(0, separator).trim(), pair.slice(separator + 1).trim()]];
  });
}

export function readCookie(source: CookieSource, name: string): string | undefined {
  if ("cookies" in source && typeof source.cookies?.get === "function") return source.cookies.get(name)?.value;
  if (!("headers" in source)) return undefined;

  const { headers } = source;
  const header = typeof headers.get === "function" ? headers.get("cookie") : (headers as Record<string, string | undefined>).cookie;
  return parseCookies(header).find(([cookieName]) => cookieName === name)?.[1];
}

/** Formats a cookie as the value of a `Set-Cookie` header. */
export function serializeCookie({ name, value, maxAge, path, domain, httpOnly, secure }: Cookie): string {
  const parts = [`${name}=${value}`, `Path=${path}`, `Max-Age=${maxAge}`, "SameSite=Lax"];
  if (domain) parts.push(`Domain=${domain}`);
  if (httpOnly) parts.push("HttpOnly");
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
