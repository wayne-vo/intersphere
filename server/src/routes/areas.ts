import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { randomId } from "../crypto.js";
import { db, now } from "../db.js";
import { resolve } from "../services/connections.js";
import * as files from "../services/files.js";
import { ServiceError } from "../services/http.js";
import * as paperless from "../services/paperless.js";

/**
 * Areas ("Bereiche") bundle what belongs together across the services:
 * a Nextcloud folder, a Paperless tag and optionally an Immich album.
 * They are per user, because every user has their own connections.
 */

interface AreaRow {
  id: string;
  user_id: string;
  name: string;
  color: string;
  nc_path: string | null;
  paperless_tag: number | null;
  immich_album: string | null;
  position: number;
  created_at: number;
  updated_at: number;
}

export interface Area {
  id: string;
  name: string;
  color: string;
  ncPath: string | null;
  paperlessTag: number | null;
  immichAlbum: string | null;
  position: number;
}

function toArea(r: AreaRow): Area {
  return {
    id: r.id,
    name: r.name,
    color: r.color,
    ncPath: r.nc_path,
    paperlessTag: r.paperless_tag,
    immichAlbum: r.immich_album,
    position: r.position,
  };
}

const MAX_AREAS = 60;
const MAX_FILE = 200 * 1024 * 1024;

const areaInput = z.object({
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  ncPath: z
    .string()
    .trim()
    .max(1000)
    .nullable()
    .optional()
    .transform((v) => (v ? files.cleanPath(v) : null)),
  paperlessTag: z.number().int().positive().nullable().optional(),
  immichAlbum: z.string().uuid().nullable().optional(),
});

function listAreas(userId: string) {
  return (db.prepare("SELECT * FROM areas WHERE user_id = ? ORDER BY position, created_at").all(userId) as unknown as AreaRow[]).map(toArea);
}

function getArea(userId: string, id: string) {
  const row = db.prepare("SELECT * FROM areas WHERE id = ? AND user_id = ?").get(id, userId) as AreaRow | undefined;
  if (!row) throw new HTTPException(404, { message: "not_found" });
  return row;
}

function insertArea(userId: string, a: z.infer<typeof areaInput>, position: number) {
  const id = randomId();
  const ts = now();
  db.prepare(
    "INSERT INTO areas (id, user_id, name, color, nc_path, paperless_tag, immich_album, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(id, userId, a.name, a.color.toLowerCase(), a.ncPath ?? null, a.paperlessTag ?? null, a.immichAlbum ?? null, position, ts, ts);
  return id;
}

function nextPosition(userId: string) {
  const row = db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS p, COUNT(*) AS n FROM areas WHERE user_id = ?").get(userId) as {
    p: number;
    n: number;
  };
  return row;
}

// ---- Suggestions ---------------------------------------------------------------------

/** "Verträge & Versicherungen" → "vertrageversicherungen"; umlauts folded so tags and folders match. */
export function normaliseName(s: string) {
  return s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "");
}

/** Finds the folder that best fits a tag name: exact match first, then one name containing the other. */
export function matchFolder(tag: string, folders: { name: string; path: string }[]) {
  const t = normaliseName(tag);
  if (t.length < 3) return folders.find((f) => normaliseName(f.name) === t) ?? null;
  return (
    folders.find((f) => normaliseName(f.name) === t) ??
    folders.find((f) => {
      const n = normaliseName(f.name);
      return n.length >= 3 && (n.startsWith(t) || t.startsWith(n) || n.includes(t) || t.includes(n));
    }) ??
    null
  );
}

const fallbackColors = ["#7c6cff", "#16a34a", "#3b82f6", "#e5484d", "#f59e0b", "#d946ef", "#0ea5e9", "#f97316", "#14b8a6", "#64748b"];
export function colorFor(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return fallbackColors[h % fallbackColors.length];
}

interface Suggestion {
  name: string;
  color: string;
  ncPath: string | null;
  paperlessTag: number | null;
  documents: number;
  /** Pre-selected in the dialog: tags that clearly matter. */
  recommended: boolean;
  source: "tag" | "folder";
}

async function suggestions(userId: string): Promise<{ items: Suggestion[]; errors: Record<string, string> }> {
  const existing = listAreas(userId);
  const usedTags = new Set(existing.map((a) => a.paperlessTag).filter(Boolean));
  const usedPaths = new Set(existing.map((a) => a.ncPath).filter(Boolean));
  const usedNames = new Set(existing.map((a) => normaliseName(a.name)));
  const errors: Record<string, string> = {};

  let folders: { name: string; path: string }[] = [];
  try {
    const r = resolve(userId, "nextcloud");
    const root = await files.list({ target: r.target, creds: r.creds }, "/");
    folders = root.items.filter((i) => i.type === "dir").map((i) => ({ name: i.name, path: i.path }));
  } catch (err) {
    errors.nextcloud = err instanceof ServiceError ? err.code : "internal";
  }

  let tags: paperless.Tag[] = [];
  try {
    const r = resolve(userId, "paperless");
    tags = (await paperless.metadata({ target: r.target, creds: r.creds })).tags;
  } catch (err) {
    errors.paperless = err instanceof ServiceError ? err.code : "internal";
  }

  const items: Suggestion[] = [];
  const taken = new Set<string>();
  const candidates = tags
    .filter((t) => !t.isInbox && t.count > 0 && !usedTags.has(t.id) && !usedNames.has(normaliseName(t.name)))
    .sort((a, b) => b.count - a.count)
    .slice(0, 16);
  // Tags with a handful of documents are worth a tile; the long tail stays unticked.
  const threshold = Math.max(3, Math.round((candidates[0]?.count ?? 0) * 0.05));
  for (const t of candidates) {
    const folder = matchFolder(
      t.name,
      folders.filter((f) => !taken.has(f.path) && !usedPaths.has(f.path)),
    );
    if (folder) taken.add(folder.path);
    items.push({
      name: t.name,
      color: /^#[0-9a-f]{6}$/i.test(t.color) && t.color.toLowerCase() !== "#a6cee3" ? t.color.toLowerCase() : colorFor(t.name),
      ncPath: folder?.path ?? null,
      paperlessTag: t.id,
      documents: t.count,
      recommended: items.length < 8 && t.count >= threshold,
      source: "tag",
    });
  }
  for (const f of folders) {
    if (taken.has(f.path) || usedPaths.has(f.path) || usedNames.has(normaliseName(f.name))) continue;
    items.push({ name: f.name, color: colorFor(f.name), ncPath: f.path, paperlessTag: null, documents: 0, recommended: false, source: "folder" });
  }
  return { items, errors };
}

// ---- Routes --------------------------------------------------------------------------

function paperlessCtx(c: Context<AppEnv>): paperless.Ctx {
  const r = resolve(c.get("user").id, "paperless");
  return { target: r.target, creds: r.creds };
}

export const areaRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/", (c) => c.json(listAreas(c.get("user").id)))

  .get("/suggestions", async (c) => c.json(await suggestions(c.get("user").id)))

  .post("/", async (c) => {
    const user = c.get("user");
    const body = areaInput.parse(await c.req.json());
    const { p, n } = nextPosition(user.id);
    if (n >= MAX_AREAS) throw new HTTPException(400, { message: "too_many_areas" });
    const id = insertArea(user.id, body, p);
    return c.json(toArea(getArea(user.id, id)), 201);
  })

  /** Creates several areas at once (from the suggestions dialog). */
  .post("/bulk", async (c) => {
    const user = c.get("user");
    const body = z.object({ items: z.array(areaInput).min(1).max(40) }).parse(await c.req.json());
    let { p, n } = nextPosition(user.id);
    if (n + body.items.length > MAX_AREAS) throw new HTTPException(400, { message: "too_many_areas" });
    db.exec("BEGIN");
    try {
      for (const a of body.items) insertArea(user.id, a, p++);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return c.json(listAreas(user.id), 201);
  })

  .put("/order", async (c) => {
    const user = c.get("user");
    const body = z.object({ ids: z.array(z.string()).max(MAX_AREAS) }).parse(await c.req.json());
    const update = db.prepare("UPDATE areas SET position = ? WHERE id = ? AND user_id = ?");
    body.ids.forEach((id, i) => update.run(i, id, user.id));
    return c.json(listAreas(user.id));
  })

  .get("/:id", (c) => c.json(toArea(getArea(c.get("user").id, c.req.param("id")))))

  .patch("/:id", async (c) => {
    const user = c.get("user");
    const row = getArea(user.id, c.req.param("id"));
    const body = areaInput.partial().parse(await c.req.json());
    const merged = {
      name: body.name ?? row.name,
      color: (body.color ?? row.color).toLowerCase(),
      nc_path: body.ncPath !== undefined ? body.ncPath : row.nc_path,
      paperless_tag: body.paperlessTag !== undefined ? body.paperlessTag : row.paperless_tag,
      immich_album: body.immichAlbum !== undefined ? body.immichAlbum : row.immich_album,
    };
    db.prepare(
      "UPDATE areas SET name = ?, color = ?, nc_path = ?, paperless_tag = ?, immich_album = ?, updated_at = ? WHERE id = ?",
    ).run(merged.name, merged.color, merged.nc_path, merged.paperless_tag, merged.immich_album, now(), row.id);
    return c.json(toArea(getArea(user.id, row.id)));
  })

  .delete("/:id", (c) => {
    const user = c.get("user");
    const row = getArea(user.id, c.req.param("id"));
    db.prepare("DELETE FROM areas WHERE id = ?").run(row.id);
    return c.json({ ok: true });
  })

  /**
   * Files a Paperless document into this area: adds the area's tag and
   * takes it out of the inbox (removes all inbox tags).
   */
  .post("/:id/assign", async (c) => {
    const user = c.get("user");
    const area = getArea(user.id, c.req.param("id"));
    if (!area.paperless_tag) throw new HTTPException(400, { message: "area_without_tag" });
    const body = z.object({ documentId: z.number().int().positive() }).parse(await c.req.json());
    const ctx = paperlessCtx(c);
    const [doc, meta] = await Promise.all([paperless.getDocument(ctx, body.documentId), paperless.metadata(ctx)]);
    const inbox = new Set(meta.tags.filter((t) => t.isInbox).map((t) => t.id));
    const tags = [...new Set([...doc.tags.filter((t) => !inbox.has(t)), area.paperless_tag])];
    const updated = await paperless.updateDocument(ctx, doc.id, { tags });
    return c.json(updated);
  })

  /**
   * "Ablegen in": hands a Nextcloud file to Paperless with the area's tag.
   * The original stays untouched until /filed confirms Paperless has the document.
   */
  .post("/:id/file-from-nextcloud", async (c) => {
    const user = c.get("user");
    const area = getArea(user.id, c.req.param("id"));
    if (!area.paperless_tag) throw new HTTPException(400, { message: "area_without_tag" });
    const { path } = z.object({ path: z.string().min(2).max(2000) }).parse(await c.req.json());
    const nc = resolve(user.id, "nextcloud");
    const file = await files.readFile({ target: nc.target, creds: nc.creds }, path, MAX_FILE);
    return c.json(await paperless.upload(paperlessCtx(c), file, { tags: [area.paperless_tag] }));
  })

  /**
   * Second half of "Ablegen in", called once the consumption task finished. The server checks
   * the task itself; only a successful task moves the original to the Nextcloud trash.
   */
  .post("/:id/filed", async (c) => {
    const user = c.get("user");
    const area = getArea(user.id, c.req.param("id"));
    const body = z.object({ taskId: z.string().min(1).max(200), path: z.string().min(2).max(2000) }).parse(await c.req.json());
    const ctx = paperlessCtx(c);
    const task = await paperless.taskStatus(ctx, body.taskId);
    if (task.status !== "SUCCESS" || !task.documentId) throw new HTTPException(409, { message: "not_consumed" });

    // Filed on purpose, so it does not need reviewing: drop inbox tags, keep the area tag.
    if (area.paperless_tag) {
      try {
        const [doc, meta] = await Promise.all([paperless.getDocument(ctx, task.documentId), paperless.metadata(ctx)]);
        const inbox = new Set(meta.tags.filter((t) => t.isInbox).map((t) => t.id));
        const tags = [...new Set([...doc.tags.filter((t) => !inbox.has(t)), area.paperless_tag])];
        if (tags.length !== doc.tags.length || doc.tags.some((t) => !tags.includes(t))) await paperless.updateDocument(ctx, doc.id, { tags });
      } catch {
        /* the document is safe in Paperless; tags are cosmetic */
      }
    }

    const nc = resolve(user.id, "nextcloud");
    let trashed = true;
    try {
      // Nextcloud moves deleted files to its trash bin.
      await files.remove({ target: nc.target, creds: nc.creds }, body.path);
    } catch (err) {
      if (!(err instanceof ServiceError && err.code === "not_found")) throw err;
      trashed = false;
    }
    return c.json({ ok: true, documentId: task.documentId, trashed });
  });
