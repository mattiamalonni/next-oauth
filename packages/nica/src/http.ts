const TIMEOUT_MS = 10_000;

type ErrorBody = { error?: unknown; error_description?: unknown; message?: unknown };

/** Finds the explanation in an error body, in the standard format (RFC 6749 §5.2) or in those of Facebook, Discord and Twitch. */
function describeError(body: unknown): string | undefined {
  const { error, error_description, message } = (body ?? {}) as ErrorBody;
  const { message: nestedMessage } = (error ?? {}) as ErrorBody;
  const texts = [error, nestedMessage, error_description, message].filter((text) => typeof text === "string" && text !== "");
  return texts.length > 0 ? texts.join(": ") : undefined;
}

/**
 * Performs a request and returns its JSON body. Throws on network errors, timeouts, non-2xx statuses, and on the errors
 * that some providers (GitHub, Slack) report with a 200 status.
 */
export async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = { Accept: "application/json", "User-Agent": "nica", ...init.headers };
  const response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });

  const body: unknown = await response.json().catch((cause: unknown) => {
    if (response.ok) throw new Error(`${url} did not return JSON`, { cause });
  });

  const isError = !response.ok || Boolean((body as ErrorBody | null)?.error);
  if (isError) throw new Error(describeError(body) ?? `${url} responded with HTTP ${response.status}`);
  return body as T;
}

/** `requestJson` authenticated with an access token. */
export const requestResource = <T>(url: string, accessToken: string, headers?: Record<string, string>): Promise<T> =>
  requestJson<T>(url, { headers: { Authorization: `Bearer ${accessToken}`, ...headers } });
