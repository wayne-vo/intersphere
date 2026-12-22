import { Agent, fetch as undiciFetch, type RequestInit, type Response } from "undici";
import { serverUrl } from "../settings.js";

export type ServiceErrorCode =
  | "not_configured"
  | "not_connected"
  | "unreachable"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "bad_response"
  | "timeout"
  | "conflict"
  | "invalid";

export class ServiceError extends Error {
  constructor(
    public code: ServiceErrorCode,
    public service: string,
    message?: string,
    public status?: number,
  ) {
    super(message ?? code);
  }
}

const insecureAgent = new Agent({ connect: { rejectUnauthorized: false } });
const defaultAgent = new Agent();

export interface Target {
  url: string;
  internalUrl: string;
  insecureTls: boolean;
}

export interface CallOptions extends Omit<RequestInit, "dispatcher"> {
  timeoutMs?: number;
  /** Return non-2xx responses instead of throwing. */
  raw?: boolean;
  /**
   * Passing a file on: the time limit ends when the answer starts, so a big download or a video is not cut off
   * after `timeoutMs`. The file is asked for uncompressed, so its length and ranges stay right.
   */
  stream?: boolean;
}

export async function call(service: string, target: Target, path: string, opts: CallOptions = {}): Promise<Response> {
  const base = serverUrl(target);
  if (!base) throw new ServiceError("not_configured", service);
  const url = /^https?:\/\//.test(path) ? path : `${base}${path.startsWith("/") ? "" : "/"}${path}`;
  const { timeoutMs = 15000, raw, stream, ...init } = opts;
  let res: Response;
  const limit = stream ? new AbortController() : null;
  const timer = limit ? setTimeout(() => limit.abort(new DOMException("Timeout", "TimeoutError")), timeoutMs) : undefined;
  try {
    res = await undiciFetch(url, {
      ...init,
      headers: { "user-agent": "Intersphere", ...(stream ? { "accept-encoding": "identity" } : {}), ...(init.headers as Record<string, string> | undefined) },
      dispatcher: target.insecureTls ? insecureAgent : defaultAgent,
      signal: limit ? limit.signal : AbortSignal.timeout(timeoutMs),
      redirect: "manual",
    });
  } catch (err) {
    const e = err as Error & { cause?: { code?: string } };
    if (e.name === "TimeoutError") throw new ServiceError("timeout", service, `Timeout after ${timeoutMs} ms`);
    throw new ServiceError("unreachable", service, e.cause?.code ?? e.message);
  } finally {
    clearTimeout(timer);
  }
  if (raw) return res;
  if (res.status === 401) throw new ServiceError("unauthorized", service, undefined, 401);
  if (res.status === 403) throw new ServiceError("forbidden", service, undefined, 403);
  if (res.status === 404) throw new ServiceError("not_found", service, undefined, 404);
  if (res.status >= 300 && res.status < 400) {
    throw new ServiceError("bad_response", service, `Redirect to ${res.headers.get("location") ?? "?"}`, res.status);
  }
  if (!res.ok) throw new ServiceError("bad_response", service, `HTTP ${res.status}`, res.status);
  return res;
}

export async function callJson<T>(service: string, target: Target, path: string, opts: CallOptions = {}): Promise<T> {
  const res = await call(service, target, path, {
    ...opts,
    headers: { accept: "application/json", ...(opts.headers as Record<string, string> | undefined) },
  });
  try {
    return (await res.json()) as T;
  } catch {
    throw new ServiceError("bad_response", service, "Invalid JSON");
  }
}
