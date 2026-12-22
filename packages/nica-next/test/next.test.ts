import { ResponseCookies } from "next/dist/compiled/@edge-runtime/cookies";
import { NextRequest } from "next/server";
import { beforeEach, expect, expectTypeOf, it, vi } from "vitest";
import type { useSession } from "../src/client.js";
import { createNica, github } from "../src/index.js";

let store: ResponseCookies;
vi.mock("next/headers", () => ({ cookies: async () => store }));

beforeEach(() => {
  store = new ResponseCookies(new Headers());
});

const auth = createNica({
  baseUrl: "https://app.test",
  secret: "x".repeat(32),
  providers: { github: github({ clientId: "id", clientSecret: "secret" }) },
  onLogin: ({ profile }) => ({ userId: profile.id, token: "private" }),
  clientSession: ({ userId }) => ({ userId }),
});

it("reads and writes the session through cookies()", async () => {
  expect(await auth.getSession()).toBeNull();
  expect(await auth.getClientSession()).toBeNull();

  await auth.setSession({ userId: "1", token: "t" });
  expect(store.get("__Host-nica_session")).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 604800 });
  expect(await auth.getSession()).toMatchObject({ userId: "1", token: "t" });
  expect(await auth.getClientSession()).toEqual({ userId: "1" });

  await auth.clearSession();
  expect(store.get("__Host-nica_session")).toMatchObject({ value: "", maxAge: 0 });
  expect(await auth.getSession()).toBeNull();
});

it("reads the session of a request, as in proxy.ts", async () => {
  await auth.setSession({ userId: "1", token: "t" });
  const { name, value } = store.get("__Host-nica_session")!;
  store = new ResponseCookies(new Headers());
  expect(await auth.getSession(new NextRequest("https://app.test", { headers: { cookie: `${name}=${value}` } }))).toMatchObject({ userId: "1" });
});

it("validates the configuration at the first use, so that apps build without secrets", async () => {
  const { handlers, getSession } = createNica({ baseUrl: undefined!, secret: undefined!, providers: {}, onLogin: () => ({}) });
  await expect(getSession()).rejects.toMatchObject({ code: "invalid_config" });
  await expect(handlers.GET(new Request("https://app.test/api/auth/session"))).rejects.toMatchObject({ code: "invalid_config" });
});

it("renews sessions and exposes the OAuth client", async () => {
  await auth.setSession({ userId: "1", token: "t" });
  expect(await auth.renewSessionCookie({ cookies: store })).toBeNull();
  expect(auth.oauth.refreshTokens).toBeTypeOf("function");
});

it("exposes the route handlers", async () => {
  const response = await auth.handlers.GET(new NextRequest("https://app.test/api/auth/login/github"));
  expect(response.headers.get("location")).toMatch(/^https:\/\/github\.com\//);
  expect((await auth.handlers.POST(new NextRequest("https://app.test/api/auth/logout", { method: "POST" }))).status).toBe(303);
});

it("types useSession from the auth object", () => {
  type Result = ReturnType<typeof useSession<typeof auth>>;
  expectTypeOf<Result["session"]>().toEqualTypeOf<{ userId: string } | null>();
});
