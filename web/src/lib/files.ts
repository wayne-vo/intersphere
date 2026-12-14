import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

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
  /** Set for entries on an external drive (SFTP, WebDAV, FTP, SMB) instead of Nextcloud. */
  drive?: string;
}

/** API prefix for Nextcloud or an external drive. */
export function fsBase(drive?: string) {
  return drive ? `/drives/${encodeURIComponent(drive)}/fs` : "/files";
}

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

export type FileKind =
  | "folder"
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "text"
  | "markdown"
  | "document"
  | "spreadsheet"
  | "presentation"
  | "archive"
  | "other";

const ext = (name: string) => name.toLowerCase().split(".").pop() ?? "";

export function fileKind(e: { type: string; mime: string; name: string }): FileKind {
  if (e.type === "dir") return "folder";
  const m = e.mime;
  const x = ext(e.name);
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  if (m === "application/pdf") return "pdf";
  if (x === "md" || x === "markdown" || m === "text/markdown") return "markdown";
  if (["docx", "doc", "odt", "rtf", "docm", "dotx"].includes(x)) return "document";
  if (["xlsx", "xls", "ods", "xlsm"].includes(x)) return "spreadsheet";
  if (["pptx", "ppt", "odp", "ppsx"].includes(x)) return "presentation";
  if (["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "tgz"].includes(x)) return "archive";
  if (
    m.startsWith("text/") ||
    ["json", "yml", "yaml", "xml", "log", "ini", "conf", "csv", "ts", "tsx", "js", "mjs", "py", "sh", "toml", "env", "sql", "css", "html"].includes(x)
  )
    return "text";
  return "other";
}

export const OFFICE_KINDS: FileKind[] = ["document", "spreadsheet", "presentation"];

export function previewUrl(e: { fileId: number | null; etag: string; drive?: string; path?: string }, size = 256, crop = true) {
  // External drives with previews (OneDrive): through the drive route.
  if (e.drive && e.path) return `/api${fsBase(e.drive)}/thumb?path=${encodeURIComponent(e.path)}&size=${size}&v=${encodeURIComponent(e.etag)}`;
  if (!e.fileId) return null;
  return `/api/files/preview?fileId=${e.fileId}&size=${size}&crop=${crop ? 1 : 0}&etag=${encodeURIComponent(e.etag)}`;
}

export function downloadUrl(path: string, inline = false, drive?: string) {
  return `/api${fsBase(drive)}/download?path=${encodeURIComponent(path)}&inline=${inline ? 1 : 0}`;
}

export function zipUrl(path: string) {
  return `/api/files/zip?path=${encodeURIComponent(path)}`;
}

export function parentOf(path: string) {
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  return "/" + parts.join("/");
}

export function joinPath(dir: string, name: string) {
  return (dir === "/" ? "" : dir) + "/" + name;
}

/** /files/<encoded segments>, or /drives/<id>/<segments> for an external drive */
export function folderRoute(path: string, drive?: string) {
  const segs = path.split("/").filter(Boolean).map(encodeURIComponent);
  return (drive ? `/drives/${encodeURIComponent(drive)}` : "/files") + (segs.length ? "/" + segs.join("/") : "");
}

/** Second drag payload next to the plain paths: enough to pin folders in the sidebar. */
export const DRAG_ENTRIES = "application/x-nexdesk-entries";
export interface DragEntry {
  path: string;
  name: string;
  type: "dir" | "file";
  drive?: string;
}

export function canWrite(e: FileEntry) {
  // Nextcloud permissions: W = write, C/K = create, D = delete, N/V = rename/move. Empty = own file (all).
  return e.permissions === "" || /[WCK]/.test(e.permissions);
}

export type SortKey = "name" | "mtime" | "size";

export function sortEntries(items: FileEntry[], key: SortKey, dir: 1 | -1) {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return [...items].sort((a, b) => {
    if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
    let r = 0;
    if (key === "name") r = collator.compare(a.name, b.name);
    else if (key === "mtime") r = a.mtime - b.mtime;
    else r = a.size - b.size;
    return r * dir || collator.compare(a.name, b.name);
  });
}

// ---- Queries -------------------------------------------------------------------------

export const filesKey = {
  folder: (path: string) => ["files", "folder", path] as const,
  drive: (drive: string, path: string) => ["files", "drive", drive, path] as const,
  recent: ["files", "recent"] as const,
  favorites: ["files", "favorites"] as const,
  trash: ["files", "trash"] as const,
  shares: ["files", "shares"] as const,
  sharesFor: (path: string) => ["files", "shares", path] as const,
  search: (q: string) => ["files", "search", q] as const,
};

export function useFolder(path: string, enabled = true, drive?: string) {
  return useQuery({
    enabled,
    queryKey: drive ? filesKey.drive(drive, path) : filesKey.folder(path),
    queryFn: () => api<{ self: FileEntry; items: FileEntry[] }>(`${fsBase(drive)}/list?path=${encodeURIComponent(path)}`),
    staleTime: drive ? 30_000 : 10_000,
  });
}

// ---- External drives -------------------------------------------------------------------

export type DriveKind = "sftp" | "webdav" | "ftp" | "smb" | "onedrive";

export interface Drive {
  id: string;
  name: string;
  kind: DriveKind;
  address: string;
  username: string;
  root: string;
  port: number | null;
  share: string;
  domain: string;
  url: string;
  secure: "none" | "explicit" | "implicit" | null;
  insecureTls: boolean;
  hasPassword: boolean;
  hasKey: boolean;
  hostKey: string | null;
  canCopy: boolean;
  account: string | null;
  needsLogin: boolean;
}

export function useDrives() {
  return useQuery({ queryKey: ["drives"], queryFn: () => api<Drive[]>("/drives"), staleTime: 60_000 });
}

export function useRecent(enabled = true) {
  return useQuery({ queryKey: filesKey.recent, queryFn: () => api<FileEntry[]>("/files/recent"), enabled });
}

export function useFavorites(enabled = true) {
  return useQuery({ queryKey: filesKey.favorites, queryFn: () => api<FileEntry[]>("/files/favorites"), enabled });
}

export function useTrash(enabled = true) {
  return useQuery({ queryKey: filesKey.trash, queryFn: () => api<TrashEntry[]>("/files/trash"), enabled });
}

export function useAllShares(enabled = true) {
  return useQuery({
    queryKey: filesKey.shares,
    queryFn: () => api<{ byMe: Share[]; withMe: Share[] }>("/files/shares"),
    enabled,
  });
}

export function useFileSearch(q: string) {
  return useQuery({
    queryKey: filesKey.search(q),
    queryFn: () => api<FileEntry[]>(`/files/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  });
}
