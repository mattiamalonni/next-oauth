import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Adapts a nica `handler` to Node.js `http`, Express and compatible frameworks.
 *
 * ```ts
 * app.use("/api/auth", toNodeHandler(auth.handler));
 * ```
 */
export function toNodeHandler(handler: (request: Request) => Promise<Response>) {
  return async (req: IncomingMessage & { originalUrl?: string }, res: ServerResponse, next?: (error: unknown) => void): Promise<void> => {
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, String(value));

      // The host is irrelevant, because nica relies on `baseUrl`. Express changes `url` in mounted handlers.
      const response = await handler(new Request(new URL(`http://localhost${req.originalUrl ?? req.url}`), { method: req.method, headers }));

      res.statusCode = response.status;
      for (const [name, value] of response.headers) if (name !== "set-cookie") res.setHeader(name, value);
      res.setHeader("Set-Cookie", response.headers.getSetCookie());
      res.end(await response.text());
    } catch (error) {
      if (next) return next(error);
      console.error(error);
      res.statusCode = 500;
      res.end("Internal Server Error");
    }
  };
}
