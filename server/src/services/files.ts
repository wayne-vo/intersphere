import { XMLParser } from "fast-xml-parser";
import { call, ServiceError, type Target } from "./http.js";
import { basicAuth } from "./nextcloud.js";
import type { NextcloudCreds } from "./connections.js";

const S = "nextcloud";

export interface FileEntry {
  name: string;
  path: string;
  type: "dir" | "file";
  size: number;
  mime: string;
  mtime: number;
  etag: string;
  fileId: number | null;
  favorite: boolean;
  hasPreview: boolean;
  shared: boolean;
  permissions: string;
}

export interface Ctx {
  target: Target;
  creds: NextcloudCreds;
}

// ---- Paths -----------------------------------------------------------------------

/** Normalises a user supplied path to "/a/b" form and rejects traversal. */
export function cleanPath(input: string | undefined | null): string {
  const raw = (input ?? "/").replace(/\\/g, "/");
  const parts = raw.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.some((p) => p === ".." || p.includes("\0"))) throw new ServiceError("invalid", S, "invalid_path");
  return "/" + parts.join("/");
}

export function joinPath(dir: string, name: string) {
  if (!name || name.includes("/") || name === "." || name === "..") throw new ServiceError("invalid", S, "invalid_name");
  return cleanPath(`${dir}/${name}`);
}

function encodePath(p: string) {
  return p
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
}

export function davRoot(ctx: Ctx) {
  return `/remote.php/dav/files/${encodeURIComponent(ctx.creds.userId)}`;
}

export function davUrl(ctx: Ctx, path: string) {
  return `${davRoot(ctx)}${encodePath(cleanPath(path))}`;
}

function auth(ctx: Ctx) {
  return { authorization: basicAuth(ctx.creds.loginName, ctx.creds.appPassword) };
}

// ---- XML -------------------------------------------------------------------------

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  parseTagValue: false,
  isArray: (name) => name === "response" || name === "propstat",
});

const PROPS = `<d:prop>
  <d:displayname/><d:getcontenttype/><d:getcontentlength/><d:getlastmodified/><d:resourcetype/><d:getetag/>
  <oc:fileid/><oc:size/><oc:favorite/><oc:permissions/><oc:share-types/><nc:has-preview/>
</d:prop>`;

const NS = `xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:nc="http://nextcloud.org/ns"`;

type Props = Record<string, unknown>;

function okProps(response: { propstat?: { status?: string; prop?: Props }[] }): Props {
  const ok = response.propstat?.find((p) => String(p.status ?? "").includes(" 200 "));
  return ok?.prop ?? {};
}

function str(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "object") return "";
  return String(v);
}

/** Turns a DAV href into a path relative to the user's root. */
function hrefToPath(href: string, root: string) {
  const decoded = decodeURIComponent(href);
  const rootDecoded = decodeURIComponent(root);
  const idx = decoded.indexOf(rootDecoded);
  const rel = idx >= 0 ? decoded.slice(idx + rootDecoded.length) : decoded;
  return cleanPath(rel);
}

function toEntry(response: { href: string; propstat?: { status?: string; prop?: Props }[] }, root: string): FileEntry {
  const p = okProps(response);
  const path = hrefToPath(response.href, root);
  const isDir = typeof p.resourcetype === "object" && p.resourcetype !== null && "collection" in (p.resourcetype as object);
  const shareTypes = p["share-types"];
  return {
    name: path === "/" ? "" : path.split("/").pop()!,
    path,
    type: isDir ? "dir" : "file",
    size: Number(isDir ? str(p.size) || 0 : str(p.getcontentlength) || str(p.size) || 0),
    mime: isDir ? "inode/directory" : str(p.getcontenttype) || "application/octet-stream",
    mtime: Date.parse(str(p.getlastmodified)) || 0,
    etag: str(p.getetag).replace(/"/g, ""),
    fileId: str(p.fileid) ? Number(str(p.fileid)) : null,
    favorite: str(p.favorite) === "1",
    hasPreview: str(p["has-preview"]) === "true",
    shared: typeof shareTypes === "object" && shareTypes !== null && Object.keys(shareTypes).length > 0,
    permissions: str(p.permissions),
  };
}

function parseMultistatus(xml: string, root: string): FileEntry[] {
  const doc = parser.parse(xml) as { multistatus?: { response?: { href: string; propstat?: { status?: string; prop?: Props }[] }[] } };
  return (doc.multistatus?.response ?? []).map((r) => toEntry(r, root));
}

// ---- Operations ------------------------------------------------------------------

export async function list(ctx: Ctx, path: string) {
  const res = await call(S, ctx.target, davUrl(ctx, path), {
    method: "PROPFIND",
    headers: { ...auth(ctx), depth: "1", "content-type": "application/xml; charset=utf-8" },
    body: `<?xml version="1.0"?><d:propfind ${NS}>${PROPS}</d:propfind>`,
  });
  const entries = parseMultistatus(await res.text(), davRoot(ctx));
  const clean = cleanPath(path);
  const self = entries.find((e) => e.path === clean) ?? entries[0];
  const items = entries.filter((e) => e !== self);
  return { self, items };
}

export async function stat(ctx: Ctx, path: string) {
  const res = await call(S, ctx.target, davUrl(ctx, path), {
    method: "PROPFIND",
    headers: { ...auth(ctx), depth: "0", "content-type": "application/xml; charset=utf-8" },
    body: `<?xml version="1.0"?><d:propfind ${NS}>${PROPS}</d:propfind>`,
  });
  const [entry] = parseMultistatus(await res.text(), davRoot(ctx));
  return entry;
}

/** Reads a whole file into memory (for handing it to another service). */
export async function readFile(ctx: Ctx, path: string) {
  const res = await call(S, ctx.target, davUrl(ctx, path), { headers: auth(ctx), raw: true, timeoutMs: 30 * 60 * 1000 });
  if (!res.ok) throw new ServiceError(res.status === 404 ? "not_found" : "bad_response", S, `HTTP ${res.status}`, res.status);
  const data = Buffer.from(await res.arrayBuffer());
  return { name: cleanPath(path).split("/").pop() ?? "document", type: res.headers.get("content-type") ?? "", data };
}

/** Opens a file for streaming (no size limit, nothing held in memory). */
export async function openFile(ctx: Ctx, path: string) {
  const res = await call(S, ctx.target, davUrl(ctx, path), { headers: auth(ctx), raw: true, stream: true, timeoutMs: 60000 });
  if (!res.ok || !res.body) throw new ServiceError(res.status === 404 ? "not_found" : "bad_response", S, `HTTP ${res.status}`, res.status);
  return { type: res.headers.get("content-type") ?? "", size: Number(res.headers.get("content-length") ?? NaN), stream: res.body as unknown as AsyncIterable<Uint8Array> };
}

export async function mkdir(ctx: Ctx, path: string) {
  const res = await call(S, ctx.target, davUrl(ctx, path), { method: "MKCOL", headers: auth(ctx), raw: true });
  if (res.status === 405) throw new ServiceError("conflict", S, "exists", 409);
  if (!res.ok) throw new ServiceError(res.status === 409 ? "not_found" : "bad_response", S, `HTTP ${res.status}`, res.status);
}

export async function remove(ctx: Ctx, path: string) {
  if (cleanPath(path) === "/") throw new ServiceError("invalid", S, "cannot_delete_root");
  await call(S, ctx.target, davUrl(ctx, path), { method: "DELETE", headers: auth(ctx) });
}

export async function moveOrCopy(ctx: Ctx, method: "MOVE" | "COPY", from: string, to: string, overwrite: boolean) {
  if (cleanPath(from) === "/") throw new ServiceError("invalid", S, "cannot_move_root");
  const base = ctx.target.internalUrl || ctx.target.url;
  const res = await call(S, ctx.target, davUrl(ctx, from), {
    method,
    headers: { ...auth(ctx), destination: `${base}${davUrl(ctx, to)}`, overwrite: overwrite ? "T" : "F" },
    raw: true,
  });
  if (res.status === 412) throw new ServiceError("conflict", S, "exists", 412);
  if (!res.ok) throw new ServiceError(res.status === 404 ? "not_found" : "bad_response", S, `HTTP ${res.status}`, res.status);
}

export async function setFavorite(ctx: Ctx, path: string, favorite: boolean) {
  await call(S, ctx.target, davUrl(ctx, path), {
    method: "PROPPATCH",
    headers: { ...auth(ctx), "content-type": "application/xml; charset=utf-8" },
    body: `<?xml version="1.0"?><d:propertyupdate ${NS}><d:set><d:prop><oc:favorite>${favorite ? 1 : 0}</oc:favorite></d:prop></d:set></d:propertyupdate>`,
  });
}

export async function favorites(ctx: Ctx) {
  const res = await call(S, ctx.target, davRoot(ctx) + "/", {
    method: "REPORT",
    headers: { ...auth(ctx), "content-type": "application/xml; charset=utf-8" },
    body: `<?xml version="1.0"?><oc:filter-files ${NS}>${PROPS}<oc:filter-rules><oc:favorite>1</oc:favorite></oc:filter-rules></oc:filter-files>`,
  });
  return parseMultistatus(await res.text(), davRoot(ctx));
}

function xmlEscape(s: string) {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

/**
 * DAV SEARCH (basicsearch) across the user's files. The scope is relative to the DAV root
 * ("/files/<user>"), as in the Nextcloud documentation.
 */
async function search(ctx: Ctx, where: string, orderBy: string, limit: number) {
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<d:searchrequest ${NS}>
  <d:basicsearch>
    <d:select>${PROPS}</d:select>
    <d:from><d:scope><d:href>/files/${xmlEscape(ctx.creds.userId)}</d:href><d:depth>infinity</d:depth></d:scope></d:from>
    <d:where>${where}</d:where>
    <d:orderby>${orderBy}</d:orderby>
    <d:limit><d:nresults>${limit}</d:nresults></d:limit>
  </d:basicsearch>
</d:searchrequest>`;
  const res = await call(S, ctx.target, "/remote.php/dav/", {
    method: "SEARCH",
    headers: { ...auth(ctx), "content-type": "text/xml; charset=utf-8" },
    body,
  });
  return parseMultistatus(await res.text(), davRoot(ctx));
}

export async function recent(ctx: Ctx, limit = 60) {
  const since = Math.floor(Date.now() / 1000) - 90 * 24 * 3600;
  const items = await search(
    ctx,
    `<d:and>
       <d:gt><d:prop><d:getlastmodified/></d:prop><d:literal>${since}</d:literal></d:gt>
       <d:not><d:is-collection/></d:not>
     </d:and>`,
    `<d:order><d:prop><d:getlastmodified/></d:prop><d:descending/></d:order>`,
    limit,
  );
  return items;
}

export async function searchByName(ctx: Ctx, q: string, limit = 50) {
  const term = xmlEscape(q.replace(/[%_]/g, (c) => `\\${c}`));
  return search(
    ctx,
    `<d:like><d:prop><d:displayname/></d:prop><d:literal>%${term}%</d:literal></d:like>`,
    `<d:order><d:prop><d:getlastmodified/></d:prop><d:descending/></d:order>`,
    limit,
  );
}

export async function searchByMime(ctx: Ctx, mimePrefix: string, limit = 200) {
  return search(
    ctx,
    `<d:like><d:prop><d:getcontenttype/></d:prop><d:literal>${xmlEscape(mimePrefix)}%</d:literal></d:like>`,
    `<d:order><d:prop><d:getlastmodified/></d:prop><d:descending/></d:order>`,
    limit,
  );
}

// ---- Trash -----------------------------------------------------------------------

export interface TrashEntry {
  id: string;
  name: string;
  originalPath: string;
  deletedAt: number;
  type: "dir" | "file";
  size: number;
  mime: string;
  fileId: number | null;
  hasPreview: boolean;
}

function trashRoot(ctx: Ctx) {
  return `/remote.php/dav/trashbin/${encodeURIComponent(ctx.creds.userId)}`;
}

export async function trash(ctx: Ctx): Promise<TrashEntry[]> {
  const res = await call(S, ctx.target, `${trashRoot(ctx)}/trash`, {
    method: "PROPFIND",
    headers: { ...auth(ctx), depth: "1", "content-type": "application/xml; charset=utf-8" },
    body: `<?xml version="1.0"?><d:propfind ${NS}><d:prop>
      <nc:trashbin-filename/><nc:trashbin-original-location/><nc:trashbin-deletion-time/>
      <d:getcontentlength/><d:resourcetype/><d:getcontenttype/><oc:fileid/><oc:size/><nc:has-preview/>
    </d:prop></d:propfind>`,
  });
  const doc = parser.parse(await res.text()) as { multistatus?: { response?: { href: string; propstat?: { status?: string; prop?: Props }[] }[] } };
  const out: TrashEntry[] = [];
  for (const r of doc.multistatus?.response ?? []) {
    const id = decodeURIComponent(r.href.replace(/\/+$/, "").split("/").pop() ?? "");
    if (!id || id === "trash") continue;
    const p = okProps(r);
    const isDir = typeof p.resourcetype === "object" && p.resourcetype !== null && "collection" in (p.resourcetype as object);
    out.push({
      id,
      name: str(p["trashbin-filename"]) || id,
      originalPath: cleanPath(str(p["trashbin-original-location"])),
      deletedAt: Number(str(p["trashbin-deletion-time"])) * 1000 || 0,
      type: isDir ? "dir" : "file",
      size: Number(str(p.getcontentlength) || str(p.size) || 0),
      mime: isDir ? "inode/directory" : str(p.getcontenttype),
      fileId: str(p.fileid) ? Number(str(p.fileid)) : null,
      hasPreview: str(p["has-preview"]) === "true",
    });
  }
  return out.sort((a, b) => b.deletedAt - a.deletedAt);
}

function trashId(id: string) {
  if (!id || id.includes("/") || id === "." || id === "..") throw new ServiceError("invalid", S, "invalid_id");
  return encodeURIComponent(id);
}

export async function restore(ctx: Ctx, id: string) {
  const base = ctx.target.internalUrl || ctx.target.url;
  await call(S, ctx.target, `${trashRoot(ctx)}/trash/${trashId(id)}`, {
    method: "MOVE",
    headers: { ...auth(ctx), destination: `${base}${trashRoot(ctx)}/restore/${trashId(id)}` },
  });
}

export async function deleteFromTrash(ctx: Ctx, id: string) {
  await call(S, ctx.target, `${trashRoot(ctx)}/trash/${trashId(id)}`, { method: "DELETE", headers: auth(ctx) });
}

export async function emptyTrash(ctx: Ctx) {
  await call(S, ctx.target, `${trashRoot(ctx)}/trash`, { method: "DELETE", headers: auth(ctx) });
}

// ---- Shares (OCS) ----------------------------------------------------------------

export interface Share {
  id: string;
  shareType: number;
  path: string;
  itemType: "file" | "folder";
  url: string | null;
  token: string | null;
  permissions: number;
  expiration: string | null;
  hasPassword: boolean;
  label: string;
  shareWith: string | null;
  shareWithName: string | null;
  createdAt: number;
}

interface OcsShare {
  id: string;
  share_type: number;
  path: string;
  item_type: "file" | "folder";
  url?: string;
  token?: string | null;
  permissions: number;
  expiration?: string | null;
  password?: string | null;
  share_with?: string | null;
  share_with_displayname?: string | null;
  label?: string | null;
  stime: number;
}

function toShare(s: OcsShare): Share {
  return {
    id: String(s.id),
    shareType: s.share_type,
    path: cleanPath(s.path),
    itemType: s.item_type,
    url: s.url ?? null,
    token: s.token ?? null,
    permissions: s.permissions,
    expiration: s.expiration ? s.expiration.slice(0, 10) : null,
    hasPassword: !!s.password || (s.share_type === 3 && !!s.share_with),
    label: s.label ?? "",
    shareWith: s.share_with ?? null,
    shareWithName: s.share_with_displayname ?? null,
    createdAt: s.stime * 1000,
  };
}

async function ocs<T>(ctx: Ctx, path: string, init: { method?: string; form?: Record<string, string> } = {}) {
  const res = await call(S, ctx.target, `/ocs/v2.php/apps/files_sharing/api/v1/${path}${path.includes("?") ? "&" : "?"}format=json`, {
    method: init.method ?? "GET",
    headers: {
      ...auth(ctx),
      "ocs-apirequest": "true",
      accept: "application/json",
      ...(init.form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: init.form ? new URLSearchParams(init.form).toString() : undefined,
    raw: true,
  });
  const text = await res.text();
  let data: { ocs?: { meta?: { statuscode?: number; message?: string }; data?: T } } = {};
  try {
    data = JSON.parse(text);
  } catch {
    /* ignore */
  }
  if (!res.ok) {
    const msg = data.ocs?.meta?.message || `HTTP ${res.status}`;
    if (res.status === 401) throw new ServiceError("unauthorized", S, msg, 401);
    if (res.status === 404) throw new ServiceError("not_found", S, msg, 404);
    throw new ServiceError("bad_response", S, msg, res.status);
  }
  return data.ocs?.data as T;
}

export async function sharesFor(ctx: Ctx, path: string) {
  const list = await ocs<OcsShare[]>(ctx, `shares?path=${encodeURIComponent(cleanPath(path))}&reshares=true`);
  return list.map(toShare);
}

export async function sharesByMe(ctx: Ctx) {
  const list = await ocs<OcsShare[]>(ctx, "shares");
  return list.map(toShare);
}

export async function sharedWithMe(ctx: Ctx) {
  const list = await ocs<OcsShare[]>(ctx, "shares?shared_with_me=true");
  return list.map(toShare);
}

export async function createLink(
  ctx: Ctx,
  path: string,
  opts: { permissions?: number; password?: string; expireDate?: string; label?: string },
) {
  const form: Record<string, string> = { path: cleanPath(path), shareType: "3" };
  if (opts.permissions) form.permissions = String(opts.permissions);
  if (opts.password) form.password = opts.password;
  if (opts.expireDate) form.expireDate = opts.expireDate;
  if (opts.label) form.label = opts.label;
  return toShare(await ocs<OcsShare>(ctx, "shares", { method: "POST", form }));
}

export async function updateShare(
  ctx: Ctx,
  id: string,
  opts: { permissions?: number; password?: string | null; expireDate?: string | null; label?: string },
) {
  const form: Record<string, string> = {};
  if (opts.permissions !== undefined) form.permissions = String(opts.permissions);
  if (opts.password !== undefined) form.password = opts.password ?? "";
  if (opts.expireDate !== undefined) form.expireDate = opts.expireDate ?? "";
  if (opts.label !== undefined) form.label = opts.label;
  return toShare(await ocs<OcsShare>(ctx, `shares/${encodeURIComponent(id)}`, { method: "PUT", form }));
}

export async function deleteShare(ctx: Ctx, id: string) {
  await ocs(ctx, `shares/${encodeURIComponent(id)}`, { method: "DELETE" });
}
