import { QueryClient, useQuery } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public detail?: string,
    public service?: string,
    public issues?: { path: string; message: string }[],
  ) {
    super(code);
  }
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
      refetchOnWindowFocus: true,
      staleTime: 15_000,
    },
  },
});

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers: {
      "x-nexdesk": "1",
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  });
  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; detail?: string; service?: string; issues?: { path: string; message: string }[] };
    if (res.status === 401 && d.error === "unauthenticated") {
      void queryClient.invalidateQueries({ queryKey: ["status"] });
    }
    throw new ApiError(res.status, d.error ?? `http_${res.status}`, d.detail, d.service, d.issues);
  }
  return data as T;
}

// ---- Types shared with the server --------------------------------------------

export type Theme = "system" | "light" | "dark";
export type Locale = "de" | "en";
export type ServiceName = "nextcloud" | "paperless" | "immich";

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "user";
  theme: Theme;
  locale: Locale;
  disabled: boolean;
  createdAt: number;
  twoFactor: boolean;
  /** 0 = no picture, otherwise a version for /api/avatars/:id */
  avatar: number;
}

export interface ServiceConfig {
  enabled: boolean;
  url: string;
  internalUrl?: string;
  insecureTls?: boolean;
}

export interface OfficeConfig extends ServiceConfig {
  jwtHeader?: string;
  hasSecret?: boolean;
  nexdeskUrl?: string;
}

export interface Services {
  nextcloud: ServiceConfig;
  paperless: ServiceConfig;
  immich: ServiceConfig;
  office: OfficeConfig;
  /** Admin view has clientId/tenant/hasSecret, users only see enabled. */
  onedrive?: OnedriveConfig;
}

export interface OnedriveConfig {
  enabled: boolean;
  clientId?: string;
  tenant?: string;
  hasSecret?: boolean;
}

export interface Status {
  needsSetup: boolean;
  version: string;
  user: User | null;
  services: Services | null;
}

export interface Connection {
  service: ServiceName;
  enabled: boolean;
  url: string;
  connected: boolean;
  account: string | null;
  connectedAt: number | null;
}

type Settled<T> = { ok: true; data: T } | { ok: false; error: string };
export interface Dashboard {
  nextcloud: Settled<{ account: string; used: number; total: number | null; free: number | null; relative: number | null }>;
  paperless: Settled<{ documents: number; inbox: number }>;
  immich: Settled<{ images: number; videos: number; total: number }>;
}

export function useStatus() {
  return useQuery({ queryKey: ["status"], queryFn: () => api<Status>("/auth/status"), staleTime: 60_000 });
}

/** Only call inside the authenticated part of the app. */
export function useMe() {
  const { data } = useStatus();
  if (!data?.user || !data.services) throw new Error("useMe() outside of an authenticated route");
  return { user: data.user, services: data.services, version: data.version };
}

export function useConnections() {
  return useQuery({ queryKey: ["connections"], queryFn: () => api<Connection[]>("/connections") });
}

export function useDashboard() {
  return useQuery({ queryKey: ["dashboard"], queryFn: () => api<Dashboard>("/dashboard"), staleTime: 60_000 });
}
