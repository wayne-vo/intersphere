import crypto from "node:crypto";
import { PassThrough, type Readable } from "node:stream";
import SftpClient from "ssh2-sftp-client";
import { ServiceError } from "../http.js";
import type { DriveConfig, Driver, RawEntry } from "./types.js";

const S = "drive";

function fingerprintOf(key: Buffer) {
  return "SHA256:" + crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/, "");
}

function mapError(err: unknown): never {
  if (err instanceof ServiceError) throw err;
  const e = err as Error & { code?: string | number; level?: string };
  const msg = String(e.message ?? "");
  if (e.level === "client-authentication" || /authentication/i.test(msg)) throw new ServiceError("unauthorized", S, "auth_failed");
  if (/host key/i.test(msg)) throw new ServiceError("forbidden", S, "host_key_mismatch");
  if (e.code === 2 || /no such file/i.test(msg)) throw new ServiceError("not_found", S);
  if (e.code === 3 || /permission denied/i.test(msg)) throw new ServiceError("forbidden", S);
  if (e.code === 4 && /exist/i.test(msg)) throw new ServiceError("conflict", S, "exists", 412);
  if (/ENOTFOUND|ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT|timed out|ECONNRESET/i.test(msg + String(e.code))) throw new ServiceError("unreachable", S, msg);
  throw new ServiceError("bad_response", S, msg);
}

export async function connectSftp(cfg: DriveConfig): Promise<Driver> {
  const client = new SftpClient();
  let seen: string | undefined;
  let mismatch = false;
  try {
    await client.connect({
      host: cfg.host,
      port: cfg.port || 22,
      username: cfg.username,
      password: cfg.password || undefined,
      privateKey: cfg.privateKey || undefined,
      passphrase: cfg.passphrase || undefined,
      readyTimeout: 15000,
      // Trust on first use: the fingerprint is pinned when the drive is saved.
      hostVerifier: (key: Buffer) => {
        seen = fingerprintOf(key);
        if (cfg.hostKey && cfg.hostKey !== seen) {
          mismatch = true;
          return false;
        }
        return true;
      },
    } as never);
  } catch (err) {
    await client.end().catch(() => undefined);
    if (mismatch) throw new ServiceError("forbidden", S, "host_key_mismatch");
    mapError(err);
  }

  const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      mapError(err);
    }
  };

  const toRaw = (name: string, s: { isDirectory: boolean; size: number; modifyTime: number }): RawEntry => ({
    name,
    type: s.isDirectory ? "dir" : "file",
    size: s.isDirectory ? 0 : s.size,
    mtime: s.modifyTime,
  });

  return {
    fingerprint: seen,
    list: (dir) =>
      wrap(async () => {
        const items = await client.list(dir);
        const out: RawEntry[] = [];
        for (const it of items) {
          if (it.name === "." || it.name === "..") continue;
          if (it.type === "l") {
            // Follow symlinks so linked folders can be opened.
            const s = await client.stat(`${dir === "/" ? "" : dir}/${it.name}`).catch(() => null);
            if (s) out.push(toRaw(it.name, s));
            continue;
          }
          out.push({ name: it.name, type: it.type === "d" ? "dir" : "file", size: it.type === "d" ? 0 : it.size, mtime: it.modifyTime });
        }
        return out;
      }),
    stat: (path) => wrap(async () => toRaw(path.split("/").pop() || "", await client.stat(path))),
    read: (path, range) =>
      wrap(async () => {
        const s = await client.stat(path);
        if (s.isDirectory) throw new ServiceError("invalid", S, "is_directory");
        const total = s.size;
        const start = range ? Math.min(range.start, Math.max(0, total - 1)) : 0;
        const end = range ? Math.min(range.end ?? total - 1, total - 1) : total - 1;
        const src = client.createReadStream(path, total > 0 ? { start, end } : {}) as unknown as Readable;
        const out = new PassThrough();
        src.on("error", (e) => out.destroy(e));
        src.pipe(out);
        return { stream: out, size: total > 0 ? end - start + 1 : 0, range: range && total > 0 ? { start, end, total } : undefined };
      }),
    write: (path, body) =>
      wrap(async () => {
        await client.put(body, path);
      }),
    mkdir: (path) =>
      wrap(async () => {
        await client.mkdir(path, false);
      }),
    remove: (path, isDir) =>
      wrap(async () => {
        if (isDir) await client.rmdir(path, true);
        else await client.delete(path);
      }),
    rename: (from, to) =>
      wrap(async () => {
        await client.rename(from, to);
      }),
    copy: (from, to) =>
      wrap(async () => {
        const s = await client.stat(from);
        if (s.isDirectory) throw new ServiceError("invalid", S, "copy_folder_unsupported");
        await client.rcopy(from, to);
      }),
    close: async () => {
      await client.end().catch(() => undefined);
    },
  };
}
