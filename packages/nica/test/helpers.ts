import { type Mock, vi } from "vitest";

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

type Route = unknown | (() => Response | Promise<Response>);
type FetchMock = Mock<(url: string, init: RequestInit) => Promise<Response>>;

/** Replaces `fetch`. Each URL answers with a JSON body, or with what its function returns. Other URLs fail. */
export function mockFetch(routes: Record<string, Route>): FetchMock {
  const mock: FetchMock = vi.fn(async (url: string) => {
    if (!(url in routes)) throw new Error(`Unexpected request: ${url}`);
    const route = routes[url];
    return typeof route === "function" ? (route() as Response) : json(route);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

export const sentHeaders = (mock: FetchMock, call: number) => new Headers(mock.mock.calls[call]![1].headers);
export const sentBody = (mock: FetchMock, call: number) => Object.fromEntries(new URLSearchParams(mock.mock.calls[call]![1].body as URLSearchParams));
