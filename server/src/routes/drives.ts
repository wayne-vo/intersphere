import { Readable } from "node:stream";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import * as files from "../services/files.js";
import { call, ServiceError } from "../services/http.js";
import { basicAuth } from "../services/nextcloud.js";
import {
  connect,
  createDrive,
  deleteDrive,
  DRIVE_KINDS,
  DriveSession,
  getDrive,
  listDrives,
  reorderDrives,
  saveConfig,
  updateDrive,
  type DriveConfig,
  type DriveKind,
} from "../services/drives/index.js";

const configSchema = z.object({
  host: z.string().trim().max(253).optional(),
  port: z.coerce.number().int().min(1).max(65535).optional().nullable(),
  username: z.string().max(200).optional(),
  /** Empty on edit = keep the stored one. */
  password: z.string().max(500).optional(),
  privateKey: z.string().max(20000).optional(),
  passphrase: z.string().max(500).optional(),
  url: z.string().trim().max(500).optional(),
  insecureTls: z.boolean().optional(),
  secure: z.enum(["none", "explicit", "implicit"]).optional(),
  share: z.string().trim().max(200).optional(),
  domain: z.string().trim().max(200).optional(),
  root: z.string().trim().max(500).optional(),
  /** Remove the stored password / key. */
  clearPassword: z.boolean().optional(),
  clearKey: z.boolean().optional(),
  /** SFTP: forget the pinned host key (after a server reinstall). */
  resetHostKey: z.boolean().optional(),
});

const driveSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(DRIVE_KINDS),
  config: configSchema,
});

/** New settings on top of the stored ones; secrets only change when given. */
function merge(kind: DriveKind, input: z.infer<typeof configSchema>, prev: DriveConfig = {}): DriveConfig {
  // OneDrive: only the root folder can be changed here, the account comes from the Microsoft sign-in.
  if (kind === "onedrive") return { ...prev, root: files.cleanPath(input.root || "/") };
  const cfg: DriveConfig = {
    host: input.host || undefined,
    port: input.port ?? undefined,
    username: input.username || undefined,
    password: input.clearPassword ? undefined : input.password || prev.password,
    privateKey: input.clearKey ? undefined : input.privateKey || prev.privateKey,
    passphrase: input.clearKey ? undefined : input.passphrase || prev.passphrase,
    hostKey: input.resetHostKey || input.host !== prev.host || (input.port ?? undefined) !== prev.port ? undefined : prev.hostKey,
    url: input.url || undefined,
    insecureTls: input.insecureTls || undefined,
    secure: kind === "ftp" ? (input.secure ?? "explicit") : undefined,
    share: input.share || undefined,
    domain: input.domain || undefined,
    root: files.cleanPath(input.root || "/"),
  };
  if (kind === "webdav" && !cfg.url) throw new ServiceError("invalid", "drive", "missing_url");
  if (kind !== "webdav" && !cfg.host) throw new ServiceError("invalid", "drive", "missing_host");
  if (kind === "smb" && !cfg.share) throw new ServiceError("invalid", "drive", "missing_share");
  return cfg;
}

/** Connects once to check the settings; pins the SFTP host key. Returns what to store. */
async function verify(kind: DriveKind, cfg: DriveConfig) {
  let current = cfg;
  const driver = await connect(kind, cfg, (next) => (current = next));
  try {
    await driver.list(cfg.root || "/");
    return { ...current, root: cfg.root, hostKey: cfg.hostKey ?? driver.fingerprint };
  } finally {
    await driver.close();
  }
}

const userId = (c: Context<AppEnv>) => c.get("user").id;
const pathQuery = z.object({ path: z.string().default("/") });

function contentDisposition(kind: "inline" | "attachment", name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function parseRange(header: string | undefined) {
  const m = /^bytes=(\d+)-(\d*)$/.exec(header ?? "");
  if (!m) return undefined;
  return { start: Number(m[1]), end: m[2] ? Number(m[2]) : undefined };
}

/** Name that does not exist yet in a Nextcloud folder: "a.pdf" → "a (2).pdf". */
async function freeNcName(ctx: files.Ctx, dir: string, name: string) {
  for (let n = 1; n < 100; n++) {
    let candidate = name;
    if (n > 1) {
      const dot = name.lastIndexOf(".");
      candidate = dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
    }
    const target = files.joinPath(dir, candidate);
    try {
      await files.stat(ctx, target);
    } catch (err) {
      if (err instanceof ServiceError && err.code === "not_found") return target;
      throw err;
    }
  }
  throw new ServiceError("conflict", "nextcloud", "exists", 412);
}

const fsRoutes = new Hono<AppEnv>()
  .get("/list", async (c) => {
    const { path } = pathQuery.parse(c.req.query());
    return c.json(await DriveSession.use(userId(c), c.req.param("id")!, (s) => s.list(path)));
  })
  .get("/stat", async (c) => {
    const { path } = pathQuery.parse(c.req.query());
    return c.json(await DriveSession.use(userId(c), c.req.param("id")!, (s) => s.stat(path)));
  })
  .get("/download", async (c) => {
    const q = z.object({ path: z.string(), inline: z.enum(["0", "1"]).default("0") }).parse(c.req.query());
    const path = files.cleanPath(q.path);
    const s = await DriveSession.open(userId(c), c.req.param("id")!);
    try {
      const meta = await s.stat(path);
      const res = await s.driver.read(s.real(path), parseRange(c.req.header("range")));
      res.stream.on("close", () => void s.close());
      res.stream.on("error", () => void s.close());
      const headers: Record<string, string> = {
        "content-type": meta.mime,
        "content-disposition": contentDisposition(q.inline === "1" ? "inline" : "attachment", meta.name || "download"),
        "cache-control": "private, no-cache",
        // smbclient can only stream whole files.
        "accept-ranges": s.kind === "smb" ? "none" : "bytes",
        "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
        "x-content-type-options": "nosniff",
      };
      if (res.size !== null) headers["content-length"] = String(res.size);
      if (res.range) {
        headers["content-range"] = `bytes ${res.range.start}-${res.range.end}/${res.range.total}`;
        headers["accept-ranges"] = "bytes";
      }
      return new Response(Readable.toWeb(res.stream) as ReadableStream, { status: res.range ? 206 : 200, headers });
    } catch (err) {
      await s.close();
      throw err;
    }
  })
  .get("/thumb", async (c) => {
    const q = z.object({ path: z.string(), size: z.coerce.number().int().min(16).max(4096).default(256) }).parse(c.req.query());
    const path = files.cleanPath(q.path);
    const s = await DriveSession.open(userId(c), c.req.param("id")!);
    try {
      if (!s.driver.thumbnail) throw new ServiceError("not_found", "drive");
      const res = await s.driver.thumbnail(s.real(path), q.size > 200 ? "large" : "small");
      res.stream.on("close", () => void s.close());
      res.stream.on("error", () => void s.close());
      const headers: Record<string, string> = {
        "content-type": /^image\//.test(res.type) ? res.type : "image/jpeg",
        // The URL carries the file's etag, so a changed file gets a new URL.
        "cache-control": "private, max-age=86400",
        "x-content-type-options": "nosniff",
      };
      if (res.size !== null) headers["content-length"] = String(res.size);
      return new Response(Readable.toWeb(res.stream) as ReadableStream, { headers });
    } catch (err) {
      await s.close();
      throw err;
    }
  })
  .put("/upload", async (c) => {
    const q = z.object({ path: z.string(), overwrite: z.enum(["0", "1"]).default("0") }).parse(c.req.query());
    const path = files.cleanPath(q.path);
    if (path === "/") throw new ServiceError("invalid", "drive", "invalid_path");
    return c.json(
      await DriveSession.use(userId(c), c.req.param("id")!, async (s) => {
        if (q.overwrite === "0" && (await s.exists(path))) throw new ServiceError("conflict", "drive", "exists", 412);
        const body = c.req.raw.body ? Readable.fromWeb(c.req.raw.body as never) : Readable.from([]);
        const len = Number(c.req.header("content-length") ?? NaN);
        await s.driver.write(s.real(path), body, Number.isFinite(len) ? len : undefined);
        return s.stat(path);
      }),
    );
  })
  .post("/mkdir", async (c) => {
    const body = z.object({ path: z.string(), name: z.string().trim().min(1).max(250) }).parse(await c.req.json());
    const target = files.joinPath(files.cleanPath(body.path), body.name);
    return c.json(
      await DriveSession.use(userId(c), c.req.param("id")!, async (s) => {
        if (await s.exists(target)) throw new ServiceError("conflict", "drive", "exists", 412);
        await s.driver.mkdir(s.real(target));
        return s.stat(target);
      }),
    );
  })
  .post("/move", async (c) => {
    const body = z.object({ from: z.string(), to: z.string(), copy: z.boolean().default(false) }).parse(await c.req.json());
    const from = files.cleanPath(body.from);
    const to = files.cleanPath(body.to);
    if (from === to) return c.json({ ok: true });
    if (to.startsWith(from + "/")) throw new ServiceError("invalid", "drive", "into_itself");
    return c.json(
      await DriveSession.use(userId(c), c.req.param("id")!, async (s) => {
        if (await s.exists(to)) throw new ServiceError("conflict", "drive", "exists", 412);
        if (body.copy) {
          if (!s.driver.copy) throw new ServiceError("invalid", "drive", "copy_unsupported");
          await s.driver.copy(s.real(from), s.real(to));
        } else await s.driver.rename(s.real(from), s.real(to));
        return s.stat(to);
      }),
    );
  })
  .post("/delete", async (c) => {
    const body = z.object({ paths: z.array(z.string()).min(1).max(200) }).parse(await c.req.json());
    await DriveSession.use(userId(c), c.req.param("id")!, async (s) => {
      for (const raw of body.paths) {
        const p = files.cleanPath(raw);
        if (p === "/") throw new ServiceError("invalid", "drive", "invalid_path");
        const st = await s.stat(p);
        await s.driver.remove(s.real(p), st.type === "dir");
      }
    });
    return c.json({ ok: true });
  })

  /** Copies files and folders from the drive into a Nextcloud folder (streamed through the server). */
  .post("/to-nextcloud", async (c) => {
    const body = z.object({ paths: z.array(z.string()).min(1).max(200), dir: z.string() }).parse(await c.req.json());
    const r = resolve(userId(c), "nextcloud");
    const ctx: files.Ctx = { target: r.target, creds: r.creds };
    const auth = basicAuth(ctx.creds.loginName, ctx.creds.appPassword);
    let count = 0;
    await DriveSession.use(userId(c), c.req.param("id")!, async (s) => {
      const copy = async (src: string, ncDir: string, depth: number): Promise<void> => {
        if (++count > 5000) throw new ServiceError("invalid", "drive", "too_many_files");
        const st = await s.stat(src);
        const target = await freeNcName(ctx, ncDir, st.name);
        if (st.type === "dir") {
          if (depth > 30) throw new ServiceError("invalid", "drive", "too_deep");
          await files.mkdir(ctx, target);
          const { items } = await s.list(src);
          for (const it of items) await copy(it.path, target, depth + 1);
          return;
        }
        const data = await s.driver.read(s.real(src));
        const headers: Record<string, string> = { authorization: auth, "content-type": st.mime, "if-none-match": "*" };
        if (data.size !== null) headers["content-length"] = String(data.size);
        if (st.mtime) headers["x-oc-mtime"] = String(Math.floor(st.mtime / 1000));
        const res = await call("nextcloud", ctx.target, files.davUrl(ctx, target), {
          method: "PUT",
          headers,
          body: Readable.toWeb(data.stream) as never,
          duplex: "half",
          raw: true,
          timeoutMs: 60 * 60 * 1000,
        } as never);
        await res.body?.cancel();
        if (res.status === 507) throw new ServiceError("bad_response", "nextcloud", "quota_exceeded", 507);
        if (!res.ok) throw new ServiceError("bad_response", "nextcloud", `HTTP ${res.status}`, res.status);
      };
      for (const p of body.paths) await copy(files.cleanPath(p), files.cleanPath(body.dir), 0);
    });
    return c.json({ ok: true, count });
  });

export const driveRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", (c) => c.json(listDrives(userId(c))))

  /** Tries the settings without saving them (for an existing drive, stored secrets fill the gaps). */
  .post("/test", async (c) => {
    const body = driveSchema.extend({ id: z.string().optional() }).parse(await c.req.json());
    const prev = body.id ? getDrive(userId(c), body.id).config : undefined;
    const cfg = await verify(body.kind, merge(body.kind, body.config, prev));
    // OneDrive may have refreshed its tokens during the test: keep them.
    if (body.id && body.kind === "onedrive" && prev) saveConfig(userId(c), body.id, { ...prev, ...cfg, root: prev.root });
    return c.json({ ok: true, hostKey: cfg.hostKey ?? null });
  })
  .post("/", async (c) => {
    const body = driveSchema.parse(await c.req.json());
    // OneDrive drives are created by the Microsoft sign-in (routes/onedrive.ts).
    if (body.kind === "onedrive") throw new ServiceError("invalid", "drive", "onedrive_signin");
    const cfg = await verify(body.kind, merge(body.kind, body.config));
    return c.json(createDrive(userId(c), body.name, body.kind, cfg), 201);
  })
  .put("/order", async (c) => {
    const body = z.object({ ids: z.array(z.string()).max(100) }).parse(await c.req.json());
    reorderDrives(userId(c), body.ids);
    return c.json({ ok: true });
  })
  .put("/:id", async (c) => {
    const body = driveSchema.parse(await c.req.json());
    const prev = getDrive(userId(c), c.req.param("id"));
    if (prev.kind !== body.kind) throw new ServiceError("invalid", "drive", "kind_change");
    const cfg = await verify(body.kind, merge(body.kind, body.config, prev.config));
    return c.json(updateDrive(userId(c), c.req.param("id"), body.name, cfg));
  })
  .delete("/:id", (c) => {
    deleteDrive(userId(c), c.req.param("id"));
    return c.json({ ok: true });
  })
  .route("/:id/fs", fsRoutes);
