import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { toNodeHandler } from "../src/node.js";

let server: Server;

async function listen(listener: RequestListener): Promise<string> {
  server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(() => new Promise((resolve) => server.close(resolve)));

it("translates requests and responses", async () => {
  const handler = vi.fn(async (request: Request) => {
    const response = new Response(`${request.method} ${new URL(request.url).pathname} ${request.headers.get("cookie")}`, { status: 201 });
    response.headers.append("Set-Cookie", "a=1");
    response.headers.append("Set-Cookie", "b=2");
    return response;
  });
  const url = await listen(toNodeHandler(handler));
  const response = await fetch(`${url}/api/auth/logout?x=1`, { method: "POST", headers: { cookie: "c=3" } });

  expect(response.status).toBe(201);
  expect(await response.text()).toBe("POST /api/auth/logout c=3");
  expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  expect(new URL(handler.mock.calls[0]![0].url).search).toBe("?x=1");
});

it("uses the original URL in mounted Express handlers", async () => {
  const handler = toNodeHandler(async (request) => new Response(new URL(request.url).pathname));
  const url = await listen((req, res) => void handler(Object.assign(req, { url: "/session", originalUrl: "/api/auth/session" }), res));
  expect(await (await fetch(url)).text()).toBe("/api/auth/session");
});

it("passes errors to Express, or responds with 500", async () => {
  const error = new Error("database down");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const handler = toNodeHandler(() => Promise.reject(error));

  const next = vi.fn();
  const url = await listen((req, res) => {
    if (req.url === "/express") void handler(req, res, next).then(() => res.end("express"));
    else void handler(req, res);
  });

  expect(await (await fetch(`${url}/express`)).text()).toBe("express");
  expect(next).toHaveBeenCalledWith(error);
  const response = await fetch(url);
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("database");
  expect(log).toHaveBeenCalledWith(error);
});
