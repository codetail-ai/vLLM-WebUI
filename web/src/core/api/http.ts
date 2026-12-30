export type FieldErrors = Record<string, { key: string; params: Record<string, unknown> }>;

export class ApiError extends Error {
  key: string;
  status: number;
  upstreamMessage: string | null;
  fields: FieldErrors | null;
  body: Record<string, unknown> | null;

  constructor(
    key: string,
    status: number,
    upstreamMessage: string | null = null,
    fields: FieldErrors | null = null,
    body: Record<string, unknown> | null = null,
  ) {
    super(key);
    this.key = key;
    this.status = status;
    this.upstreamMessage = upstreamMessage;
    this.fields = fields;
    this.body = body;
  }
}

const unauthorizedListeners = new Set<() => void>();

export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export async function throwApiError(res: Response): Promise<never> {
  const data = await res.json().catch(() => ({ detail: "unknown" }));
  const key = typeof data.detail === "string" ? data.detail : "unknown";
  if (key === "auth.unauthorized") unauthorizedListeners.forEach((listener) => listener());
  const upstream = typeof data.upstream_message === "string" ? data.upstream_message : null;
  const fields =
    data.fields !== null && typeof data.fields === "object" ? (data.fields as FieldErrors) : null;
  throw new ApiError(key, res.status, upstream, fields, data);
}

const TIMEOUT_MS = 60_000;

export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new ApiError("timeout", 0);
    }
    throw error;
  }
  if (!res.ok) await throwApiError(res);
  return res;
}

export async function getJson<T>(path: string): Promise<T> {
  return (await request(path)).json();
}

export function sendJson(method: string, path: string, body: unknown): Promise<Response> {
  return request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  return (await sendJson("POST", path, body)).json();
}
