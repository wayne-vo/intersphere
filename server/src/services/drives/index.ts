import { posix } from "node:path";
import { decrypt, encrypt, randomId } from "../../crypto.js";
import { db, now } from "../../db.js";
import { cleanPath, type FileEntry } from "../files.js";
import { ServiceError } from "../http.js";
import { connectFtp } from "./ftp.js";
import { mimeFor } from "./mime.js";
import { connectSftp } from "./sftp.js";
import { connectSmb } from "./smb.js";
import { connectOnedrive } from "./onedrive.js";
import type { DriveConfig, DriveKind, Driver, RawEntry } from "./types.js";
import { connectWebdav } from "./webdav.js";

export * from "./types.js";

const PREVIEWABLE = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?|mp4|mov|m4v|pdf|docx?|xlsx?|pptx?)$/i;

interface DriveRow {
  id: string;
  user_id: string;
  name: string;
  kind: DriveKind;
  data_enc: string;
  position: number;
  created_at: number;
  updated_at: number;
}

export interface DriveInfo {
  id: string;
  name: string;
  kind: DriveKind;
  /** Host or URL to tell drives apart – no secrets. */
  address: string;
  username: string;
  root: string;
  port: number | null;
  share: string;
  domain: string;
  url: string;
  secure: DriveConfig["secure"] | null;
  insecureTls: boolean;
  hasPassword: boolean;
  hasKey: boolean;
  hostKey: string | null;
  canCopy: boolean;
  /** OneDrive: the Microsoft account. */
  account: string | null;
  needsLogin: boolean;
}

export function describe(kind: DriveKind, cfg: DriveConfig) {
  if (kind === "webdav") return cfg.url ?? "";
  if (kind === "smb") return `//${cfg.host ?? ""}/${cfg.share ?? ""}`;
  if (kind === "onedrive") return cfg.account ?? "OneDrive";
  return `${cfg.host ?? ""}${cfg.port ? ":" + cfg.port : ""}`;
}

function info(row: DriveRow): DriveInfo {
  const cfg = decrypt<DriveConfig>(row.data_enc);
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    address: describe(row.kind, cfg),
    username: row.kind === "onedrive" ? "" : (cfg.username ?? ""),
    root: cfg.root ?? "/",
    port: cfg.port ?? null,
    share: cfg.share ?? "",
    domain: cfg.domain ?? "",
    url: cfg.url ?? "",
    secure: cfg.secure ?? null,
    insecureTls: !!cfg.insecureTls,
    hasPassword: !!cfg.password,
    hasKey: !!cfg.privateKey,
    hostKey: cfg.hostKey ?? null,
    canCopy: row.kind === "webdav" || row.kind === "sftp" || row.kind === "onedrive",
    account: cfg.account ?? null,
    needsLogin: row.kind === "onedrive" && !cfg.refreshToken,
  };
}

export function listDrives(userId: string): DriveInfo[] {
  const rows = db.prepare("SELECT * FROM drives WHERE user_id = ? ORDER BY position, created_at").all(userId) as unknown as DriveRow[];
  return rows.map(info);
}

function row(userId: string, id: string) {
  const r = db.prepare("SELECT * FROM drives WHERE id = ? AND user_id = ?").get(id, userId) as DriveRow | undefined;
  if (!r) throw new ServiceError("not_found", "drive", "unknown_drive", 404);
  return r;
}

export function getDrive(userId: string, id: string) {
  const r = row(userId, id);
  return { info: info(r), kind: r.kind, config: decrypt<DriveConfig>(r.data_enc) };
}

export function createDrive(userId: string, name: string, kind: DriveKind, cfg: DriveConfig) {
  const id = randomId();
  const ts = now();
  const pos = (db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS p FROM drives WHERE user_id = ?").get(userId) as { p: number }).p;
  db.prepare("INSERT INTO drives (id, user_id, name, kind, data_enc, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    id,
    userId,
    name,
    kind,
    encrypt(cfg),
    pos,
    ts,
    ts,
  );
  return info(row(userId, id));
}

export function updateDrive(userId: string, id: string, name: string, cfg: DriveConfig) {
  row(userId, id);
  db.prepare("UPDATE drives SET name = ?, data_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(name, encrypt(cfg), now(), id, userId);
  return info(row(userId, id));
}

/** Stores new settings without touching the name (token refresh). */
export function saveConfig(userId: string, id: string, cfg: DriveConfig) {
  db.prepare("UPDATE drives SET data_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(encrypt(cfg), now(), id, userId);
}

export function deleteDrive(userId: string, id: string) {
  db.prepare("DELETE FROM drives WHERE id = ? AND user_id = ?").run(id, userId);
}

export function reorderDrives(userId: string, ids: string[]) {
  const stmt = db.prepare("UPDATE drives SET position = ? WHERE id = ? AND user_id = ?");
  ids.forEach((id, i) => stmt.run(i, id, userId));
}

/** onUpdate: called when the driver changed its settings (OneDrive refreshed its tokens). */
export function connect(kind: DriveKind, cfg: DriveConfig, onUpdate?: (cfg: DriveConfig) => void): Promise<Driver> {
  switch (kind) {
    case "sftp":
      return connectSftp(cfg);
    case "ftp":
      return connectFtp(cfg);
    case "webdav":
      return connectWebdav(cfg);
    case "smb":
      return connectSmb(cfg);
    case "onedrive":
      return connectOnedrive(cfg, onUpdate);
  }
}

/**
 * A connected drive with paths relative to its root folder, returning the same
 * entries as the Nextcloud file API so the file views can show both.
 */
export class DriveSession {
  private constructor(
    readonly id: string,
    readonly kind: DriveKind,
    readonly driver: Driver,
    private readonly root: string,
  ) {}

  static async open(userId: string, id: string) {
    const d = getDrive(userId, id);
    const persist = (cfg: DriveConfig) => saveConfig(userId, id, cfg);
    return new DriveSession(id, d.kind, await connect(d.kind, d.config, persist), cleanPath(d.config.root || "/"));
  }

  /** Runs fn and always closes the connection afterwards. */
  static async use<T>(userId: string, id: string, fn: (s: DriveSession) => Promise<T>) {
    const s = await DriveSession.open(userId, id);
    try {
      return await fn(s);
    } finally {
      await s.close();
    }
  }

  real(path: string) {
    return posix.join(this.root, cleanPath(path));
  }

  entry(path: string, raw: RawEntry): FileEntry & { drive: string } {
    const p = cleanPath(path);
    return {
      name: p === "/" ? "" : p.split("/").pop()!,
      path: p,
      type: raw.type,
      size: raw.size,
      mime: raw.type === "dir" ? "inode/directory" : raw.mime && raw.mime !== "application/octet-stream" ? raw.mime : mimeFor(raw.name || p),
      mtime: raw.mtime,
      etag: `${raw.mtime}-${raw.size}`,
      fileId: null,
      favorite: false,
      // OneDrive renders previews for pictures, videos, PDFs and Office files.
      hasPreview: !!this.driver.thumbnail && raw.type === "file" && PREVIEWABLE.test(raw.name || p),
      shared: false,
      permissions: "",
      drive: this.id,
    };
  }

  async list(path: string) {
    const p = cleanPath(path);
    const [self, items] = await Promise.all([this.stat(p), this.driver.list(this.real(p))]);
    const prefix = p === "/" ? "" : p;
    return { self, items: items.filter((i) => i.name && !i.name.includes("/")).map((i) => this.entry(`${prefix}/${i.name}`, i)) };
  }

  async stat(path: string) {
    const p = cleanPath(path);
    if (p === "/" && this.root === "/") return this.entry("/", { name: "", type: "dir", size: 0, mtime: 0 });
    return this.entry(p, await this.driver.stat(this.real(p)));
  }

  async exists(path: string) {
    try {
      await this.driver.stat(this.real(path));
      return true;
    } catch (err) {
      if (err instanceof ServiceError && err.code === "not_found") return false;
      throw err;
    }
  }

  close() {
    return this.driver.close();
  }
}
