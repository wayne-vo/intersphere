import { api } from "./api";
import { fsBase, joinPath, parentOf, type FileEntry } from "./files";
import { original, thumb, type AssetInfo } from "./photos";

/** Viewers behind the editor ignore their keyboard shortcuts while it is open. */
let openEditors = 0;
export const isEditorOpen = () => openEditors > 0;
export const editorOpened = (d: 1 | -1) => void (openEditors += d);

export interface SaveOption {
  key: string;
  label: string;
  hint?: string;
}

/** Edited files are PNG for formats that may be transparent, JPEG otherwise. */
export function editedType(mime: string) {
  return /^image\/(png|gif|webp|avif|svg)/.test(mime) ? "image/png" : "image/jpeg";
}

export function editedName(name: string, type: string) {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (type === "image/png") return `${base}.png`;
  return `${base}.${ext === "jpeg" ? "jpeg" : "jpg"}`;
}

/** "Bild.jpg" → "Bild bearbeitet.jpg" */
export function copyName(name: string, suffix: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} ${suffix}${name.slice(dot)}` : `${name} ${suffix}`;
}

/** Formats the browser decodes itself; others (HEIC, RAW, …) are edited from a server-side JPEG. */
const WEB_IMAGES = /^image\/(jpeg|png|webp|gif|avif|bmp)$/;

export function isEditableImage(e: { type?: string; mime: string }) {
  return e.type !== "dir" && e.mime.startsWith("image/") && e.mime !== "image/svg+xml";
}

class SaveError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

async function putBlob<T>(url: string, file: File): Promise<T> {
  const res = await fetch(url, {
    method: "PUT",
    headers: { "x-intersphere": "1", "content-type": file.type },
    body: file,
    credentials: "same-origin",
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new SaveError(res.status, data?.error ?? `http_${res.status}`);
  return data as T;
}

// ---- Files (Nextcloud and external drives) ----------------------------------------------

export function fileSources(e: FileEntry): string[] {
  const orig = `/api${fsBase(e.drive)}/download?path=${encodeURIComponent(e.path)}&inline=1&v=${encodeURIComponent(e.etag)}`;
  const preview = e.fileId && e.hasPreview ? `/api/files/preview?fileId=${e.fileId}&size=4096&crop=0&etag=${encodeURIComponent(e.etag)}` : null;
  return WEB_IMAGES.test(e.mime) || !preview ? [orig, ...(preview ? [preview] : [])] : [orig, preview];
}

function withNumber(name: string, n: number) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

/** Replaces the file (Nextcloud keeps a version) and returns the new entry. */
export function overwriteFile(e: FileEntry, file: File) {
  return putBlob<FileEntry>(`/api${fsBase(e.drive)}/upload?path=${encodeURIComponent(e.path)}&overwrite=1`, file);
}

/** Saves next to the original under a free name. */
export async function saveCopy(e: FileEntry, file: File, name: string): Promise<FileEntry> {
  const dir = parentOf(e.path);
  for (let n = 1; n < 50; n++) {
    const target = joinPath(dir, n === 1 ? name : withNumber(name, n));
    try {
      const res = await putBlob<FileEntry | null>(`/api${fsBase(e.drive)}/upload?path=${encodeURIComponent(target)}&overwrite=0`, file);
      return res ?? { ...e, name: target.split("/").pop()!, path: target };
    } catch (err) {
      if (!(err instanceof SaveError) || err.status !== 412) throw err;
    }
  }
  throw new Error("exists");
}

// ---- Photos (Immich) -----------------------------------------------------------------------

export function photoSources(info: AssetInfo): string[] {
  const full = thumb(info.id, "fullsize");
  const preview = thumb(info.id, "preview");
  return info.mime && WEB_IMAGES.test(info.mime) ? [original(info.id), full, preview] : [full, preview];
}

/**
 * Uploads the edited picture as a new asset with the original's date, albums and favourite;
 * with `replace` the original then goes to the Immich trash (Immich cannot swap the file of an asset).
 */
export async function savePhoto(info: AssetInfo, file: File, replace: boolean) {
  const created = Date.parse(info.createdAt);
  const albums = info.albums ?? [];
  const q = new URLSearchParams({
    name: file.name,
    mtime: String(Number.isFinite(created) ? created : Date.now()),
    ...(albums[0] ? { albumId: albums[0].id } : {}),
  });
  const res = await putBlob<{ id: string; duplicate?: boolean }>(`/api/photos/upload?${q}`, file);
  for (const a of albums.slice(1)) await api(`/photos/albums/${a.id}/assets`, { method: "PUT", body: { ids: [res.id] } }).catch(() => undefined);
  if (info.favorite) await api("/photos/favorite", { method: "PUT", body: { ids: [res.id], favorite: true } }).catch(() => undefined);
  if (replace && res.id !== info.id) await api("/photos/assets/trash", { body: { ids: [info.id] } });
  return res.id;
}
