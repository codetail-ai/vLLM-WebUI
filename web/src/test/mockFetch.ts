import { vi } from "vitest";

export interface FetchHandler {
  method: string;
  path: string;
  status: number;
  body: unknown;
  wait?: Promise<unknown>;
}

export function mockFetch(handlers: FetchHandler[]) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const handler = handlers.find((h) => h.method === method && url.endsWith(h.path));
    if (!handler) throw new Error(`no fetch handler for ${method} ${url}`);
    if (handler.wait) await handler.wait;
    return new Response(JSON.stringify(handler.body), {
      status: handler.status,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}
