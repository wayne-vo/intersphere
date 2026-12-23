import { decrypt, encrypt } from "../crypto.js";
import { db, now } from "../db.js";
import { getServices, type ServiceName } from "../settings.js";
import { ServiceError, type Target } from "./http.js";

export interface NextcloudCreds {
  loginName: string;
  appPassword: string;
  userId: string;
}
export interface PaperlessCreds {
  token: string;
}
export interface ImmichCreds {
  apiKey: string;
  /** Signed-in session, only for the locked folder (services/photoLocked.ts). */
  session?: string;
  /** Never stored: act as this opened session instead of with the API key. */
  elevated?: string;
}
export type CredsFor<S extends ServiceName> = S extends "nextcloud"
  ? NextcloudCreds
  : S extends "paperless"
    ? PaperlessCreds
    : ImmichCreds;

export function saveConnection<S extends ServiceName>(userId: string, service: S, account: string, creds: CredsFor<S>) {
  db.prepare(
    `INSERT INTO connections (user_id, service, account, data_enc, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, service) DO UPDATE SET account = excluded.account, data_enc = excluded.data_enc, created_at = excluded.created_at`,
  ).run(userId, service, account, encrypt(creds), now());
}

/** Changes the stored credentials of an existing connection. */
export function updateCreds<S extends ServiceName>(userId: string, service: S, creds: CredsFor<S>) {
  db.prepare("UPDATE connections SET data_enc = ? WHERE user_id = ? AND service = ?").run(encrypt(creds), userId, service);
}

export function deleteConnection(userId: string, service: ServiceName) {
  db.prepare("DELETE FROM connections WHERE user_id = ? AND service = ?").run(userId, service);
}

export function listConnections(userId: string) {
  return db
    .prepare("SELECT service, account, created_at FROM connections WHERE user_id = ?")
    .all(userId) as { service: ServiceName; account: string; created_at: number }[];
}

export function getConnection<S extends ServiceName>(userId: string, service: S): { account: string; creds: CredsFor<S> } | null {
  const row = db
    .prepare("SELECT account, data_enc FROM connections WHERE user_id = ? AND service = ?")
    .get(userId, service) as { account: string; data_enc: string } | undefined;
  if (!row) return null;
  return { account: row.account, creds: decrypt<CredsFor<S>>(row.data_enc) };
}

/** Resolves the admin config and the user's credentials, or throws a ServiceError. */
export function resolve<S extends ServiceName>(userId: string, service: S): { target: Target; account: string; creds: CredsFor<S> } {
  const cfg = getServices()[service];
  if (!cfg.enabled || !cfg.url) throw new ServiceError("not_configured", service);
  const conn = getConnection(userId, service);
  if (!conn) throw new ServiceError("not_connected", service);
  return { target: cfg, account: conn.account, creds: conn.creds };
}
