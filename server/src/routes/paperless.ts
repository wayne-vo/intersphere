import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import * as files from "../services/files.js";
import { call, ServiceError } from "../services/http.js";
import * as paperless from "../services/paperless.js";
import { getServices } from "../settings.js";
import { expiry, shareSchema } from "./share.js";

const MAX_UPLOAD = 200 * 1024 * 1024;
const indexCache = new Map<string, { at: number; data: paperless.IndexEntry[] }>();

function ctxFor(c: Context<AppEnv>): paperless.Ctx {
  const r = resolve(c.get("user").id, "paperless");
  return { target: r.target, creds: r.creds };
}

const idParam = (c: Context) => z.coerce.number().int().positive().parse(c.req.param("id"));

async function relay(c: Context<AppEnv>, path: string, kind: "inline" | "attachment", cache: string) {
  const ctx = ctxFor(c);
  const headers: Record<string, string> = { ...paperless.headers(ctx.creds), accept: "*/*" };
  const range = c.req.header("range");
  if (range) headers.range = range;
  const res = await call("paperless", ctx.target, path, { headers, raw: true, timeoutMs: 120000 });
  if (res.status === 404) throw new ServiceError("not_found", "paperless");
  if (res.status >= 400) throw new ServiceError("bad_response", "paperless", `HTTP ${res.status}`, res.status);
  const out = new Headers();
  for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  const disp = res.headers.get("content-disposition");
  if (disp) out.set("content-disposition", kind === "inline" ? disp.replace(/^attachment/, "inline") : disp.replace(/^inline/, "attachment"));
  out.set("cache-control", cache);
  out.set("x-content-type-options", "nosniff");
  out.set("content-security-policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
  return new Response(res.body as unknown as ReadableStream, { status: res.status, headers: out });
}

const csv = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0) : undefined));

export const paperlessRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/meta", async (c) => c.json(await paperless.metadata(ctxFor(c))))

  .get("/documents", async (c) => {
    const q = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(30),
        query: z.string().trim().max(200).optional(),
        tags: csv,
        correspondent: z.coerce.number().int().min(0).optional(),
        documentType: z.coerce.number().int().min(0).optional(),
        excludeTags: csv,
        excludeCorrespondents: csv,
        excludeTypes: csv,
        inbox: z.enum(["0", "1"]).optional(),
        year: z.coerce.number().int().min(1900).max(2999).optional(),
        ordering: z.enum(["-created", "created", "-added", "added", "title", "-title"]).optional(),
      })
      .parse(c.req.query());
    return c.json(
      await paperless.listDocuments(ctxFor(c), {
        ...q,
        query: q.query || undefined,
        inbox: q.inbox === "1",
      }),
    );
  })

  /** Virtual folders: a compact list of all documents, kept for half a minute per user. */
  .get("/index", async (c) => {
    const user = c.get("user").id;
    const hit = indexCache.get(user);
    if (hit && Date.now() - hit.at < 30_000 && c.req.query("fresh") !== "1") return c.json(hit.data);
    const data = await paperless.documentIndex(ctxFor(c));
    indexCache.set(user, { at: Date.now(), data });
    return c.json(data);
  })

  .get("/documents/:id", async (c) => c.json(await paperless.getDocument(ctxFor(c), idParam(c))))

  .patch("/documents/:id", async (c) => {
    const body = z
      .object({
        title: z.string().trim().min(1).max(128).optional(),
        tags: z.array(z.number().int().positive()).optional(),
        correspondent: z.number().int().positive().nullable().optional(),
        document_type: z.number().int().positive().nullable().optional(),
        created: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        archive_serial_number: z.number().int().min(0).nullable().optional(),
      })
      .parse(await c.req.json());
    return c.json(await paperless.updateDocument(ctxFor(c), idParam(c), body));
  })

  .delete("/documents/:id", async (c) => {
    await paperless.deleteDocument(ctxFor(c), idParam(c));
    return c.json({ ok: true });
  })

  .post("/documents/:id/share", async (c) => {
    const body = shareSchema.extend({ original: z.boolean().default(false) }).parse(await c.req.json());
    const base = getServices().paperless.url;
    if (!base) throw new ServiceError("not_configured", "paperless");
    const slug = await paperless.createShareLink(ctxFor(c), idParam(c), expiry(body.expiresDays), body.original);
    return c.json({ url: `${base}/share/${slug}` });
  })

  .post("/documents/:id/notes", async (c) => {
    const { note } = z.object({ note: z.string().trim().min(1).max(5000) }).parse(await c.req.json());
    await paperless.addNote(ctxFor(c), idParam(c), note);
    return c.json({ ok: true });
  })
  .delete("/documents/:id/notes/:noteId", async (c) => {
    await paperless.deleteNote(ctxFor(c), idParam(c), z.coerce.number().int().positive().parse(c.req.param("noteId")));
    return c.json({ ok: true });
  })

  .get("/documents/:id/thumb", (c) => relay(c, `/api/documents/${idParam(c)}/thumb/`, "inline", "private, max-age=86400"))
  .get("/documents/:id/preview", (c) => relay(c, `/api/documents/${idParam(c)}/preview/`, "inline", "private, max-age=300"))
  .get("/documents/:id/download", (c) =>
    relay(c, `/api/documents/${idParam(c)}/download/${c.req.query("original") === "1" ? "?original=true" : ""}`, "attachment", "private, no-cache"),
  )

  .put("/upload", async (c) => {
    const q = z
      .object({ name: z.string().trim().min(1).max(250), title: z.string().trim().max(128).optional(), tag: z.coerce.number().int().positive().optional() })
      .parse(c.req.query());
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > MAX_UPLOAD) throw new ServiceError("invalid", "paperless", "too_large");
    const data = Buffer.from(await c.req.arrayBuffer());
    if (data.length > MAX_UPLOAD) throw new ServiceError("invalid", "paperless", "too_large");
    return c.json(await paperless.upload(ctxFor(c), { name: q.name, type: c.req.header("content-type") ?? "", data }, { title: q.title, tags: q.tag ? [q.tag] : undefined }));
  })

  /** Sends a file from the user's Nextcloud straight to Paperless. */
  .post("/from-nextcloud", async (c) => {
    const { path } = z.object({ path: z.string() }).parse(await c.req.json());
    const nc = resolve(c.get("user").id, "nextcloud");
    const file = await files.readFile({ target: nc.target, creds: nc.creds }, path, MAX_UPLOAD);
    return c.json(await paperless.upload(ctxFor(c), file));
  })

  .get("/tasks/:id", async (c) => c.json(await paperless.taskStatus(ctxFor(c), c.req.param("id"))));
