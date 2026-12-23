import { HTTPException } from "hono/http-exception";
import { checkRateLimit, clearFailures } from "../auth.js";
import { now } from "../db.js";
import { resolve, updateCreds } from "./connections.js";
import { call, callJson, ServiceError } from "./http.js";
import * as immich from "./immich.js";
import type { BucketView, Ctx } from "./immich.js";

/**
 * Immich's locked folder. An API key may put photos in, but never see them: that takes a signed-in session which
 * was opened with the PIN. So Intersphere signs in once with the Immich password, keeps that session (encrypted,
 * with the connection; never the password) and opens it with the PIN. Which of the user's devices may look is
 * decided here, per Intersphere session and only in memory.
 */

const S = "immich";
export const LOCKED: BucketView = { visibility: "locked", withStacked: "false" };

/** As long as Immich keeps the folder open. */
const OPEN_MS = 15 * 60_000;
const open = new Map<string, { userId: string; token: string; until: number }>();

const bearer = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" });

function openFor(userId: string, device: string) {
  const o = open.get(device);
  if (!o) return null;
  // Also shut when Immich was disconnected or connected anew in the meantime.
  if (o.userId === userId && o.until > now() && resolve(userId, S).creds.session === o.token) return o;
  open.delete(device);
  return null;
}

/** Access including the locked photos, if the folder is open on this device. */
export function openCtx(userId: string, device: string): Ctx | null {
  const o = openFor(userId, device);
  if (!o) return null;
  const { target, creds } = resolve(userId, S);
  return { target, creds: { ...creds, elevated: o.token } };
}

export function requireOpen(userId: string, device: string): Ctx {
  const ctx = openCtx(userId, device);
  if (!ctx) throw new HTTPException(423, { message: "photos_locked" });
  return ctx;
}

export interface LockedStatus {
  /** Immich before 1.133 has no locked folder. */
  supported: boolean;
  hasPin: boolean;
  /** The Immich password is needed once (or again, after Immich ended the session). */
  needsPassword: boolean;
  email: string;
  /** Open on this device until then. */
  until: number | null;
}

export async function status(userId: string, device: string): Promise<LockedStatus> {
  const { target, creds } = resolve(userId, S);
  const headers = immich.headers(creds);
  const [me, auth] = await Promise.all([
    callJson<{ email: string }>(S, target, "/api/users/me", { headers }),
    callJson<{ pinCode?: boolean }>(S, target, "/api/auth/status", { headers }).catch((err) => {
      if (err instanceof ServiceError && err.code === "not_found") return null;
      throw err;
    }),
  ]);
  return { supported: !!auth, hasPin: !!auth?.pinCode, needsPassword: !creds.session, email: me.email, until: openFor(userId, device)?.until ?? null };
}

/** Opens the folder on this device. `create`: there is no PIN yet, this becomes it. */
export async function unlock(userId: string, device: string, { pin, password, create }: { pin: string; password?: string; create?: boolean }) {
  const { target, creds } = resolve(userId, S);
  const limit = `locked:${userId}`;
  checkRateLimit(limit);
  let token = creds.session;
  if (password) {
    const me = await callJson<{ email: string }>(S, target, "/api/users/me", { headers: immich.headers(creds) });
    const login = await call(S, target, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: me.email, password }),
      raw: true,
    });
    if (!login.ok) {
      await login.body?.cancel();
      if (login.status === 400 || login.status === 401) throw new HTTPException(400, { message: "immich_password" });
      throw new ServiceError("bad_response", S, `HTTP ${login.status}`, login.status);
    }
    const old = token;
    token = ((await login.json()) as { accessToken: string }).accessToken;
    updateCreds(userId, S, { ...creds, session: token });
    if (old) await endSession(userId, old);
  }
  if (!token) throw new HTTPException(400, { message: "immich_password_needed" });

  const post = (path: string) => call(S, target, path, { method: "POST", headers: bearer(token), body: JSON.stringify({ pinCode: pin }), raw: true });
  let res = create ? await post("/api/auth/pin-code") : null;
  if (!res || res.ok) {
    await res?.body?.cancel();
    res = await post("/api/auth/session/unlock");
  }
  if (!res.ok) {
    const detail = await res.text();
    if (res.status === 401) {
      // Immich ended the session (password changed, signed out everywhere).
      updateCreds(userId, S, { ...creds, session: undefined });
      throw new HTTPException(400, { message: "immich_password_needed" });
    }
    if (/wrong pin/i.test(detail)) throw new HTTPException(400, { message: "wrong_pin" });
    throw new ServiceError("bad_response", S, `HTTP ${res.status}`, res.status);
  }
  await res.body?.cancel();
  clearFailures(limit);
  for (const [k, o] of open) if (o.until <= now()) open.delete(k);
  open.set(device, { userId, token, until: now() + OPEN_MS });
}

/** Shuts the folder on this device, and in Immich's session once no other device has it open. */
export async function lock(userId: string, device: string) {
  const o = open.get(device);
  open.delete(device);
  if (!o || [...open.values()].some((x) => x.token === o.token && x.until > now())) return;
  await call(S, resolve(userId, S).target, "/api/auth/session/lock", { method: "POST", headers: bearer(o.token), raw: true })
    .then((r) => r.body?.cancel())
    .catch(() => undefined);
}

/** Signs a session out of Immich (best effort). */
export async function endSession(userId: string, token: string) {
  await call(S, resolve(userId, S).target, "/api/auth/logout", { method: "POST", headers: bearer(token), raw: true })
    .then((r) => r.body?.cancel())
    .catch(() => undefined);
}
