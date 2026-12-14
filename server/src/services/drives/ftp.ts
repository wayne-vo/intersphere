import { PassThrough } from "node:stream";
import { Client, FTPError, FileType } from "basic-ftp";
import { ServiceError } from "../http.js";
import type { DriveConfig, Driver, RawEntry } from "./types.js";

const S = "drive";

function mapError(err: unknown): never {
  if (err instanceof ServiceError) throw err;
  if (err instanceof FTPError) {
    if (err.code === 530) throw new ServiceError("unauthorized", S, "auth_failed");
    if (err.code === 550) throw new ServiceError("not_found", S, err.message);
    if (err.code === 553 || err.code === 532) throw new ServiceError("forbidden", S, err.message);
    throw new ServiceError("bad_response", S, err.message);
  }
  const e = err as Error & { code?: string };
  const msg = `${e.code ?? ""} ${e.message ?? ""}`;
  if (/ENOTFOUND|ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT|Timeout|ECONNRESET/i.test(msg)) throw new ServiceError("unreachable", S, msg.trim());
  throw new ServiceError("bad_response", S, msg.trim());
}

async function open(cfg: DriveConfig) {
  const client = new Client(30000);
  try {
    await client.access({
      host: cfg.host,
      port: cfg.port || (cfg.secure === "implicit" ? 990 : 21),
      user: cfg.username || "anonymous",
      password: cfg.password || "",
      secure: cfg.secure === "implicit" ? "implicit" : cfg.secure === "explicit",
      secureOptions: { rejectUnauthorized: !cfg.insecureTls },
    });
  } catch (err) {
    client.close();
    mapError(err);
  }
  return client;
}

/** FTP can only transfer one file per connection at a time, so a download gets its own connection. */
export async function connectFtp(cfg: DriveConfig): Promise<Driver> {
  const client = await open(cfg);
  const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      mapError(err);
    }
  };
  const parent = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
  const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const toRaw = (f: { name: string; type: FileType; size: number; modifiedAt?: Date; isDirectory: boolean }): RawEntry => ({
    name: f.name,
    type: f.isDirectory ? "dir" : "file",
    size: f.isDirectory ? 0 : f.size,
    mtime: f.modifiedAt?.getTime() ?? 0,
  });
  const stat = async (path: string): Promise<RawEntry> => {
    if (path === "/") return { name: "", type: "dir", size: 0, mtime: 0 };
    const items = await client.list(parent(path));
    const hit = items.find((f) => f.name === base(path));
    if (!hit) throw new ServiceError("not_found", S);
    return toRaw(hit);
  };

  return {
    list: (dir) => wrap(async () => (await client.list(dir)).filter((f) => f.name !== "." && f.name !== "..").map(toRaw)),
    stat: (path) => wrap(() => stat(path)),
    read: (path, range) =>
      wrap(async () => {
        const s = await stat(path);
        if (s.type === "dir") throw new ServiceError("invalid", S, "is_directory");
        // FTP can resume from an offset but not stop early: a range always runs to the end.
        const start = range && s.size > 0 ? Math.min(range.start, s.size - 1) : 0;
        const dl = await open(cfg);
        const out = new PassThrough();
        dl.downloadTo(out, path, start)
          .catch((e) => out.destroy(e as Error))
          .finally(() => dl.close());
        return { stream: out, size: s.size - start, range: range && s.size > 0 ? { start, end: s.size - 1, total: s.size } : undefined };
      }),
    write: (path, body) =>
      wrap(async () => {
        await client.uploadFrom(body, path);
      }),
    mkdir: (path) =>
      wrap(async () => {
        await client.send(`MKD ${path}`);
      }),
    remove: (path, isDir) =>
      wrap(async () => {
        if (isDir) await client.removeDir(path);
        else await client.remove(path);
      }),
    rename: (from, to) =>
      wrap(async () => {
        await client.rename(from, to);
      }),
    close: async () => client.close(),
  };
}
