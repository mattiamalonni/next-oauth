// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { SessionProvider, type SessionProviderProps, useSession } from "../src/index.js";

type User = { userId: string };

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const render = (props: SessionProviderProps = {}) => {
  let current = props;
  const wrapper = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, createElement(SessionProvider, current, children));
  const view = renderHook(() => useSession<User>(), { wrapper });
  return {
    result: view.result,
    rerender: (props: SessionProviderProps) => {
      current = props;
      view.rerender();
    },
  };
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(cleanup);

describe("without initialSession", () => {
  it("requests the session", async () => {
    fetchMock.mockImplementation(async () => json({ userId: "1" }));
    const { result } = render({ basePath: "/auth" });
    expect(result.current).toMatchObject({ session: null, isLoading: true, error: null });
    await waitFor(() => expect(result.current).toMatchObject({ session: { userId: "1" }, isLoading: false, error: null }));
    expect(fetchMock.mock.calls[0]![0]).toBe("/auth/session");
  });

  it("reports anonymous users", async () => {
    fetchMock.mockImplementation(async () => json(null));
    const { result } = render();
    await waitFor(() => expect(result.current).toMatchObject({ session: null, isLoading: false, error: null }));
  });

  it.each([
    ["HTTP errors", async () => json({}, 500), /HTTP 500/],
    ["network failures", async () => Promise.reject(new TypeError("offline")), /offline/],
    ["non-Error values", async () => Promise.reject("odd"), /odd/],
  ])("reports %s, and recovers with refresh", async (_, response, message) => {
    fetchMock.mockImplementation(response as () => Promise<Response>);
    const { result } = render();
    await waitFor(() => expect(result.current.error?.message).toMatch(message));
    expect(result.current.isLoading).toBe(false);

    fetchMock.mockImplementation(async () => json({ userId: "1" }));
    await act(() => result.current.refresh());
    expect(result.current).toMatchObject({ session: { userId: "1" }, error: null });
  });
});

describe("with initialSession", () => {
  it.each([{ userId: "1" }, null])("does not request the session when it is %j", (initialSession) => {
    const { result } = render({ initialSession });
    expect(result.current).toMatchObject({ session: initialSession, isLoading: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("follows the server when it sends a new session", () => {
    const { result, rerender } = render({ initialSession: { userId: "1" } });
    rerender({ initialSession: { userId: "2" } });
    expect(result.current.session).toEqual({ userId: "2" });
    rerender({ initialSession: null });
    expect(result.current.session).toBeNull();
  });
});

describe("logout", () => {
  it("posts to nica and clears the session", async () => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
    const { result } = render({ initialSession: { userId: "1" } });
    await act(() => result.current.logout());
    expect(result.current.session).toBeNull();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/auth/logout", expect.objectContaining({ method: "POST" }));
  });

  it("rejects on failure, keeping the session", async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    const { result } = render({ initialSession: { userId: "1" } });
    await act(() => expect(result.current.logout()).rejects.toThrow("HTTP 500"));
    expect(result.current.session).toEqual({ userId: "1" });
  });
});

it("waits for a pending request before logging out, because it could renew the session", async () => {
  let respond!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => (respond = resolve)));
  fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
  const { result } = render({ initialSession: { userId: "1" } });

  await act(async () => {
    void result.current.refresh();
    const logout = result.current.logout();
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    respond(json({ userId: "1" }));
    await logout;
  });
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/auth/session", "/api/auth/logout"]);
  expect(result.current.session).toBeNull();
});

it("ignores responses that arrive out of order", async () => {
  const pending: ((response: Response) => void)[] = [];
  fetchMock.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  const { result } = render({ initialSession: null });

  await act(async () => {
    const first = result.current.refresh();
    const second = result.current.refresh();
    pending[1]!(json({ userId: "new" }));
    await second;
    pending[0]!(json({ userId: "old" }));
    await first;
  });
  expect(result.current.session).toEqual({ userId: "new" });
});

it("throws outside of the provider", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(() => renderHook(() => useSession())).toThrow("inside <SessionProvider>");
});

it("gets the type of the session from the auth object", () => {
  type Auth = { getClientSession: (source: Request) => Promise<User | null>; other: string };
  expectTypeOf(useSession<Auth>)
    .returns.toHaveProperty("session")
    .toEqualTypeOf<User | null>();
  expectTypeOf(useSession<User>)
    .returns.toHaveProperty("session")
    .toEqualTypeOf<User | null>();
});
