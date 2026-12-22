import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, userPrefs, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import { call, ServiceError } from "../services/http.js";
import { basicAuth } from "../services/nextcloud.js";
import * as files from "../services/files.js";

function ctxFor(c: Context<AppEnv>): files.Ctx {
  const r = resolve(c.get("user").id, "nextcloud");
  return { target: r.target, creds: r.creds };
}

const PASS_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"];

function contentDisposition(kind: "inline" | "attachment", name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** Streams an upstream response to the client, keeping range and caching headers. */
function relay(upstream: Response, extra: Record<string, string> = {}) {
  const headers = new Headers();
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(upstream.body, { status: upstream.status, headers });
}

const pathQuery = z.object({ path: z.string().default("/") });

export const fileRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/list", async (c) => {
    const { path } = pathQuery.parse(c.req.query());
    return c.json(await files.list(ctxFor(c), files.cleanPath(path)));
  })

  .get("/stat", async (c) => {
    const { path } = pathQuery.parse(c.req.query());
    return c.json(await files.stat(ctxFor(c), path));
  })

  /** Recently changed files, without the folders the user excluded on the Today page. */
  .get("/recent", async (c) => {
    const prefs = userPrefs(c.get("user"));
    const excluded = (Array.isArray(prefs.recentExclude) ? prefs.recentExclude : []).filter((x): x is string => typeof x === "string").map((x) => files.cleanPath(x));
    const items = await files.recent(ctxFor(c), excluded.length ? 200 : 60);
    const keep = items.filter((e) => !excluded.some((x) => x === "/" || e.path === x || e.path.startsWith(x + "/")));
    return c.json(keep.slice(0, 60));
  })
  .get("/favorites", async (c) => c.json(await files.favorites(ctxFor(c))))

  .get("/search", async (c) => {
    const q = z.string().trim().min(1).max(100).parse(c.req.query("q"));
    return c.json(await files.searchByName(ctxFor(c), q));
  })

  .get("/media", async (c) => {
    const ctx = ctxFor(c);
    const [img, vid] = await Promise.all([files.searchByMime(ctx, "image/", 300), files.searchByMime(ctx, "video/", 100)]);
    return c.json([...img, ...vid].sort((a, b) => b.mtime - a.mtime));
  })

  // ---- Binary: preview, download, zip, upload -------------------------------------
  .get("/preview", async (c) => {
    const q = z
      .object({
        fileId: z.coerce.number().int().positive(),
        size: z.coerce.number().int().min(32).max(4096).default(256),
        crop: z.enum(["0", "1"]).default("1"),
        etag: z.string().optional(),
      })
      .parse(c.req.query());
    const ctx = ctxFor(c);
    const params = new URLSearchParams({
      fileId: String(q.fileId),
      x: String(q.size),
      y: String(q.size),
      a: q.crop === "1" ? "0" : "1",
      mode: q.crop === "1" ? "cover" : "fill",
      forceIcon: "0",
    });
    const res = await call("nextcloud", ctx.target, `/index.php/core/preview?${params}`, {
      headers: { authorization: basicAuth(ctx.creds.loginName, ctx.creds.appPassword) },
      raw: true,
      timeoutMs: 30000,
    });
    if (!res.ok) {
      await res.body?.cancel();
      return c.body(null, res.status === 404 ? 404 : 502);
    }
    // Previews are keyed by etag in the URL, so they can be cached aggressively.
    return relay(res as unknown as Response, { "cache-control": q.etag ? "private, max-age=2592000, immutable" : "private, max-age=300" });
  })

  .get("/download", async (c) => {
    const q = z.object({ path: z.string(), inline: z.enum(["0", "1"]).default("0") }).parse(c.req.query());
    const ctx = ctxFor(c);
    const path = files.cleanPath(q.path);
    const headers: Record<string, string> = { authorization: basicAuth(ctx.creds.loginName, ctx.creds.appPassword) };
    const range = c.req.header("range");
    if (range) headers.range = range;
    const ifNoneMatch = c.req.header("if-none-match");
    if (ifNoneMatch) headers["if-none-match"] = ifNoneMatch;
    const res = await call("nextcloud", ctx.target, files.davUrl(ctx, path), { headers, raw: true, stream: true, timeoutMs: 60000 });
    if (res.status === 404) throw new ServiceError("not_found", "nextcloud");
    if (res.status >= 400) throw new ServiceError("bad_response", "nextcloud", `HTTP ${res.status}`, res.status);
    const name = path.split("/").pop() || "download";
    return relay(res as unknown as Response, {
      "content-disposition": contentDisposition(q.inline === "1" ? "inline" : "attachment", name),
      "cache-control": "private, no-cache",
      // Never let a downloaded HTML/SVG file run scripts on our origin.
      "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
      "x-content-type-options": "nosniff",
    });
  })

  .get("/zip", async (c) => {
    const { path } = pathQuery.parse(c.req.query());
    const ctx = ctxFor(c);
    const clean = files.cleanPath(path);
    const res = await call("nextcloud", ctx.target, files.davUrl(ctx, clean), {
      headers: { authorization: basicAuth(ctx.creds.loginName, ctx.creds.appPassword), accept: "application/zip" },
      raw: true,
      stream: true,
      timeoutMs: 600000,
    });
    if (!res.ok) throw new ServiceError("bad_response", "nextcloud", `HTTP ${res.status}`, res.status);
    const name = (clean.split("/").pop() || "Dateien") + ".zip";
    return relay(res as unknown as Response, { "content-disposition": contentDisposition("attachment", name) });
  })

  .put("/upload", async (c) => {
    const q = z.object({ path: z.string(), overwrite: z.enum(["0", "1"]).default("0"), mtime: z.coerce.number().optional(), ifMatch: z.string().max(200).optional() }).parse(c.req.query());
    const ctx = ctxFor(c);
    const path = files.cleanPath(q.path);
    if (path === "/") throw new ServiceError("invalid", "nextcloud", "invalid_path");
    const headers: Record<string, string> = {
      authorization: basicAuth(ctx.creds.loginName, ctx.creds.appPassword),
      "content-type": c.req.header("content-type") || "application/octet-stream",
    };
    const len = c.req.header("content-length");
    if (len) headers["content-length"] = len;
    if (q.overwrite === "0") headers["if-none-match"] = "*";
    // Editor saves: only overwrite the version that was opened (etags are stored without quotes).
    if (q.ifMatch) headers["if-match"] = `"${q.ifMatch.replace(/"/g, "")}"`;
    if (q.mtime) headers["x-oc-mtime"] = String(Math.floor(q.mtime / 1000));
    const res = await call("nextcloud", ctx.target, files.davUrl(ctx, path), {
      method: "PUT",
      headers,
      body: c.req.raw.body as never,
      duplex: "half",
      raw: true,
      timeoutMs: 60 * 60 * 1000,
    } as never);
    await res.body?.cancel();
    if (res.status === 412) throw new ServiceError("conflict", "nextcloud", q.ifMatch ? "changed" : "exists", 412);
    if (res.status === 507) throw new ServiceError("bad_response", "nextcloud", "quota_exceeded", 507);
    if (!res.ok) throw new ServiceError(res.status === 409 ? "not_found" : "bad_response", "nextcloud", `HTTP ${res.status}`, res.status);
    return c.json(await files.stat(ctx, path));
  })

  // ---- Mutations ------------------------------------------------------------------
  .post("/mkdir", async (c) => {
    const body = z.object({ path: z.string(), name: z.string().trim().min(1).max(250) }).parse(await c.req.json());
    const ctx = ctxFor(c);
    const target = files.joinPath(files.cleanPath(body.path), body.name);
    await files.mkdir(ctx, target);
    return c.json(await files.stat(ctx, target));
  })

  .post("/move", async (c) => {
    const body = z.object({ from: z.string(), to: z.string(), copy: z.boolean().default(false), overwrite: z.boolean().default(false) }).parse(await c.req.json());
    const ctx = ctxFor(c);
    const from = files.cleanPath(body.from);
    const to = files.cleanPath(body.to);
    if (from === to) return c.json({ ok: true });
    if (to.startsWith(from + "/")) throw new ServiceError("invalid", "nextcloud", "into_itself");
    await files.moveOrCopy(ctx, body.copy ? "COPY" : "MOVE", from, to, body.overwrite);
    return c.json(await files.stat(ctx, to));
  })

  .post("/delete", async (c) => {
    const body = z.object({ paths: z.array(z.string()).min(1).max(200) }).parse(await c.req.json());
    const ctx = ctxFor(c);
    for (const p of body.paths) await files.remove(ctx, p);
    return c.json({ ok: true });
  })

  .post("/favorite", async (c) => {
    const body = z.object({ path: z.string(), favorite: z.boolean() }).parse(await c.req.json());
    await files.setFavorite(ctxFor(c), body.path, body.favorite);
    return c.json({ ok: true });
  })

  // ---- Trash ----------------------------------------------------------------------
  .get("/trash", async (c) => c.json(await files.trash(ctxFor(c))))
  .post("/trash/restore", async (c) => {
    const body = z.object({ ids: z.array(z.string()).min(1).max(200) }).parse(await c.req.json());
    const ctx = ctxFor(c);
    for (const id of body.ids) await files.restore(ctx, id);
    return c.json({ ok: true });
  })
  .post("/trash/delete", async (c) => {
    const body = z.object({ ids: z.array(z.string()).min(1).max(200) }).parse(await c.req.json());
    const ctx = ctxFor(c);
    for (const id of body.ids) await files.deleteFromTrash(ctx, id);
    return c.json({ ok: true });
  })
  .post("/trash/empty", async (c) => {
    await files.emptyTrash(ctxFor(c));
    return c.json({ ok: true });
  })
  .get("/trash/preview", async (c) => {
    const q = z.object({ fileId: z.coerce.number().int().positive(), size: z.coerce.number().int().min(32).max(1024).default(256) }).parse(c.req.query());
    const ctx = ctxFor(c);
    const res = await call(
      "nextcloud",
      ctx.target,
      `/index.php/apps/files_trashbin/preview?fileId=${q.fileId}&x=${q.size}&y=${q.size}&a=0`,
      { headers: { authorization: basicAuth(ctx.creds.loginName, ctx.creds.appPassword) }, raw: true },
    );
    if (!res.ok) {
      await res.body?.cancel();
      return c.body(null, 404);
    }
    return relay(res as unknown as Response, { "cache-control": "private, max-age=3600" });
  })

  // ---- Shares ---------------------------------------------------------------------
  .get("/shares", async (c) => {
    const path = c.req.query("path");
    const ctx = ctxFor(c);
    if (path) return c.json(await files.sharesFor(ctx, path));
    const [byMe, withMe] = await Promise.all([files.sharesByMe(ctx), files.sharedWithMe(ctx)]);
    return c.json({ byMe, withMe });
  })
  .post("/shares", async (c) => {
    const body = z
      .object({
        path: z.string(),
        permissions: z.number().int().min(1).max(31).optional(),
        password: z.string().max(200).optional(),
        expireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        label: z.string().max(100).optional(),
      })
      .parse(await c.req.json());
    return c.json(await files.createLink(ctxFor(c), body.path, body));
  })
  .patch("/shares/:id", async (c) => {
    const body = z
      .object({
        permissions: z.number().int().min(1).max(31).optional(),
        password: z.string().max(200).nullable().optional(),
        expireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        label: z.string().max(100).optional(),
      })
      .parse(await c.req.json());
    return c.json(await files.updateShare(ctxFor(c), c.req.param("id"), body));
  })
  .delete("/shares/:id", async (c) => {
    await files.deleteShare(ctxFor(c), c.req.param("id"));
    return c.json({ ok: true });
  });
