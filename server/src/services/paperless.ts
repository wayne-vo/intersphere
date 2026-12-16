import { FormData } from "undici";
import { call, callJson, ServiceError, type Target } from "./http.js";
import type { PaperlessCreds } from "./connections.js";

const S = "paperless";
/**
 * No pinned API version: newer Paperless-ngx releases reject old versions (HTTP 406),
 * and the responses we use are compatible across versions (e.g. `created_date` vs `created`).
 */
const ACCEPT = "application/json";

export function headers(creds: PaperlessCreds) {
  return { authorization: `Token ${creds.token}`, accept: ACCEPT };
}

export interface Ctx {
  target: Target;
  creds: PaperlessCreds;
}

export async function obtainToken(target: Target, username: string, password: string) {
  const res = await callJson<{ token: string }>(S, target, "/api/token/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  return res.token;
}

export async function getProfile(target: Target, creds: PaperlessCreds) {
  const p = await callJson<{ username?: string; first_name?: string; last_name?: string; email?: string }>(S, target, "/api/profile/", {
    headers: headers(creds),
  });
  const name = [p.first_name, p.last_name].filter(Boolean).join(" ");
  return { account: name || p.username || "Paperless" };
}

export async function stats(target: Target, creds: PaperlessCreds) {
  const s = await callJson<{ documents_total?: number; documents_inbox?: number | null }>(S, target, "/api/statistics/", {
    headers: headers(creds),
  });
  return { documents: s.documents_total ?? 0, inbox: s.documents_inbox ?? 0 };
}

// ---- Documents -------------------------------------------------------------------

interface RawDoc {
  id: number;
  title: string;
  content?: string;
  tags: number[];
  correspondent: number | null;
  document_type: number | null;
  storage_path?: number | null;
  created: string;
  created_date?: string;
  modified: string;
  added: string;
  archive_serial_number: number | null;
  original_file_name: string | null;
  archived_file_name?: string | null;
  page_count?: number | null;
  mime_type?: string;
  notes?: { id: number; note: string; created: string; user?: { username?: string } | number }[];
  __search_hit__?: { score: number; highlights: string; rank: number };
}

export interface Doc {
  id: number;
  title: string;
  tags: number[];
  correspondent: number | null;
  documentType: number | null;
  created: string; // YYYY-MM-DD
  added: string;
  modified: string;
  asn: number | null;
  originalName: string | null;
  pageCount: number | null;
  mime: string | null;
  highlight: string | null;
}

function toDoc(d: RawDoc): Doc {
  return {
    id: d.id,
    title: d.title,
    tags: d.tags ?? [],
    correspondent: d.correspondent,
    documentType: d.document_type,
    created: (d.created_date ?? d.created ?? "").slice(0, 10),
    added: d.added,
    modified: d.modified,
    asn: d.archive_serial_number,
    originalName: d.original_file_name,
    pageCount: d.page_count ?? null,
    mime: d.mime_type ?? null,
    highlight: d.__search_hit__?.highlights ? stripHtml(d.__search_hit__.highlights) : null,
  };
}

function stripHtml(s: string) {
  return s
    .replace(/<\/?span[^>]*>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export interface ListQuery {
  page: number;
  pageSize: number;
  query?: string;
  tags?: number[];
  correspondent?: number;
  /** 0 = documents without a correspondent / document type. */
  documentType?: number;
  inbox?: boolean;
  ordering?: string;
  /** Created in this year (virtual folders). */
  year?: number;
  /** Hide documents with any of these tags / correspondents / document types. */
  excludeTags?: number[];
  excludeCorrespondents?: number[];
  excludeTypes?: number[];
}

export async function listDocuments(ctx: Ctx, q: ListQuery) {
  const p = new URLSearchParams({
    page: String(q.page),
    page_size: String(q.pageSize),
    truncate_content: "true",
    fields: "id,title,tags,correspondent,document_type,created,created_date,added,modified,archive_serial_number,original_file_name,page_count,mime_type,__search_hit__",
  });
  if (q.query) p.set("query", q.query);
  else p.set("ordering", q.ordering ?? "-created");
  if (q.tags?.length) p.set("tags__id__all", q.tags.join(","));
  if (q.correspondent === 0) p.set("correspondent__isnull", "true");
  else if (q.correspondent) p.set("correspondent__id", String(q.correspondent));
  if (q.documentType === 0) p.set("document_type__isnull", "true");
  else if (q.documentType) p.set("document_type__id", String(q.documentType));
  if (q.year) p.set("created__year", String(q.year));
  if (q.excludeTags?.length) p.set("tags__id__none", q.excludeTags.join(","));
  if (q.excludeCorrespondents?.length) p.set("correspondent__id__none", q.excludeCorrespondents.join(","));
  if (q.excludeTypes?.length) p.set("document_type__id__none", q.excludeTypes.join(","));
  if (q.inbox) p.set("is_in_inbox", "true");
  const res = await callJson<{ count: number; next: string | null; results: RawDoc[] }>(S, ctx.target, `/api/documents/?${p}`, {
    headers: headers(ctx.creds),
  });
  return { count: res.count, hasMore: !!res.next, results: res.results.map(toDoc) };
}

/** One line per document, just enough to build the virtual folders (year, correspondent, type, tags). */
export interface IndexEntry {
  id: number;
  y: number;
  c: number | null;
  t: number | null;
  g: number[];
}

export async function documentIndex(ctx: Ctx): Promise<IndexEntry[]> {
  const out: IndexEntry[] = [];
  for (let page = 1; page <= 200; page++) {
    const p = new URLSearchParams({ page: String(page), page_size: "1000", fields: "id,tags,correspondent,document_type,created,created_date", ordering: "-created" });
    const res = await callJson<{ next: string | null; results: Pick<RawDoc, "id" | "tags" | "correspondent" | "document_type" | "created" | "created_date">[] }>(
      S,
      ctx.target,
      `/api/documents/?${p}`,
      { headers: headers(ctx.creds), timeoutMs: 60000 },
    );
    for (const d of res.results) {
      out.push({ id: d.id, y: Number((d.created_date ?? d.created ?? "").slice(0, 4)) || 0, c: d.correspondent ?? null, t: d.document_type ?? null, g: d.tags ?? [] });
    }
    if (!res.next) break;
  }
  return out;
}

export async function getDocument(ctx: Ctx, id: number) {
  const d = await callJson<RawDoc>(S, ctx.target, `/api/documents/${id}/`, { headers: headers(ctx.creds) });
  let notes: { id: number; note: string; created: string; user: string | null }[] = [];
  try {
    const raw = await callJson<NonNullable<RawDoc["notes"]>>(S, ctx.target, `/api/documents/${id}/notes/`, { headers: headers(ctx.creds) });
    notes = raw.map((n) => ({ id: n.id, note: n.note, created: n.created, user: typeof n.user === "object" ? (n.user?.username ?? null) : null }));
  } catch {
    /* notes may be disabled */
  }
  return { ...toDoc(d), content: (d.content ?? "").slice(0, 20000), notes };
}

export async function updateDocument(
  ctx: Ctx,
  id: number,
  patch: { title?: string; tags?: number[]; correspondent?: number | null; document_type?: number | null; created?: string; archive_serial_number?: number | null },
) {
  const body: Record<string, unknown> = { ...patch };
  if (patch.created) body.created = patch.created; // date only is accepted by every version
  const d = await callJson<RawDoc>(S, ctx.target, `/api/documents/${id}/`, {
    method: "PATCH",
    headers: { ...headers(ctx.creds), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return toDoc(d);
}

export async function deleteDocument(ctx: Ctx, id: number) {
  const res = await call(S, ctx.target, `/api/documents/${id}/`, { method: "DELETE", headers: headers(ctx.creds), raw: true });
  if (!res.ok && res.status !== 204) throw new ServiceError("bad_response", S, `HTTP ${res.status}`, res.status);
}

/** Public share link (Paperless ≥ 1.18): /share/<slug> on the Paperless address, no login needed. */
export async function createShareLink(ctx: Ctx, id: number, expiration: string | null, original: boolean) {
  const res = await callJson<{ slug: string }>(S, ctx.target, "/api/share_links/", {
    method: "POST",
    headers: { ...headers(ctx.creds), "content-type": "application/json" },
    body: JSON.stringify({ document: id, expiration, file_version: original ? "original" : "archive" }),
  });
  return res.slug;
}

export async function addNote(ctx: Ctx, id: number, note: string) {
  await callJson(S, ctx.target, `/api/documents/${id}/notes/`, {
    method: "POST",
    headers: { ...headers(ctx.creds), "content-type": "application/json" },
    body: JSON.stringify({ note }),
  });
}

export async function deleteNote(ctx: Ctx, id: number, noteId: number) {
  await call(S, ctx.target, `/api/documents/${id}/notes/?id=${noteId}`, { method: "DELETE", headers: headers(ctx.creds) });
}

// ---- Metadata --------------------------------------------------------------------

export interface Tag {
  id: number;
  name: string;
  color: string;
  textColor: string;
  isInbox: boolean;
  count: number;
}
export interface Named {
  id: number;
  name: string;
  count: number;
}

async function all<T>(ctx: Ctx, path: string): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = `${path}?page_size=1000&ordering=name`;
  for (let i = 0; next && i < 10; i++) {
    const res: { results: T[]; next: string | null } = await callJson(S, ctx.target, next, { headers: headers(ctx.creds) });
    out.push(...res.results);
    // `next` is absolute and uses Paperless' own idea of its host; keep only the path.
    next = res.next ? res.next.replace(/^https?:\/\/[^/]+/, "") : null;
  }
  return out;
}

export async function metadata(ctx: Ctx) {
  const [tags, correspondents, types] = await Promise.all([
    all<{ id: number; name: string; color?: string; text_color?: string; is_inbox_tag?: boolean; document_count?: number }>(ctx, "/api/tags/"),
    all<{ id: number; name: string; document_count?: number }>(ctx, "/api/correspondents/"),
    all<{ id: number; name: string; document_count?: number }>(ctx, "/api/document_types/"),
  ]);
  return {
    tags: tags.map<Tag>((t) => ({
      id: t.id,
      name: t.name,
      color: t.color ?? "#a6cee3",
      textColor: t.text_color ?? "#000000",
      isInbox: !!t.is_inbox_tag,
      count: t.document_count ?? 0,
    })),
    correspondents: correspondents.map<Named>((c) => ({ id: c.id, name: c.name, count: c.document_count ?? 0 })),
    documentTypes: types.map<Named>((c) => ({ id: c.id, name: c.name, count: c.document_count ?? 0 })),
  };
}

// ---- Upload ----------------------------------------------------------------------

export async function upload(ctx: Ctx, file: { name: string; type: string; data: Buffer }, opts: { title?: string; tags?: number[] } = {}) {
  const form = new FormData();
  form.append("document", new Blob([new Uint8Array(file.data)], { type: file.type || "application/octet-stream" }), file.name);
  if (opts.title) form.append("title", opts.title);
  for (const t of opts.tags ?? []) form.append("tags", String(t));
  const res = await call(S, ctx.target, "/api/documents/post_document/", {
    method: "POST",
    headers: headers(ctx.creds),
    body: form,
    raw: true,
    timeoutMs: 300000,
  });
  const text = await res.text();
  if (!res.ok) throw new ServiceError("bad_response", S, text.slice(0, 200) || `HTTP ${res.status}`, res.status);
  // Paperless returns the task id as a JSON string.
  try {
    return { taskId: String(JSON.parse(text)) };
  } catch {
    return { taskId: text.replace(/"/g, "") };
  }
}

export async function taskStatus(ctx: Ctx, taskId: string) {
  const res = await callJson<{ status: string; result?: string | null; related_document?: string | number | null }[]>(
    S,
    ctx.target,
    `/api/tasks/?task_id=${encodeURIComponent(taskId)}`,
    { headers: headers(ctx.creds) },
  );
  const t = res[0];
  if (!t) return { status: "PENDING", documentId: null, message: null };
  return {
    status: t.status,
    documentId: t.related_document ? Number(t.related_document) : null,
    message: t.result ?? null,
  };
}
