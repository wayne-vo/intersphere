import { useCallback } from "react";
import { useInfiniteQuery, useQuery, type QueryClient } from "@tanstack/react-query";
import { thumbHashToDataURL } from "thumbhash";
import { api, useStatus } from "./api";

export interface Asset {
  id: string;
  type: "IMAGE" | "VIDEO";
  ratio: number;
  createdAt: string;
  /** Seconds. */
  duration: number | null;
  favorite: boolean;
  /** Base64 ThumbHash from Immich: a blurred preview shown until the real thumbnail is there. */
  thumbhash?: string | null;
  /** Immich user the photo belongs to; partner photos and shared albums contain other people's (`useIsMine`). */
  owner?: string;
  /** Id of the video part of a Live Photo. */
  live?: string;
  /** Top photo of a stack; `count` includes it. */
  stack?: { id: string; count: number };
}

export interface AssetInfo extends Asset {
  fileName: string;
  mime: string | null;
  camera: string | null;
  lens: string | null;
  exposure: string;
  place: string | null;
  lat: number | null;
  lon: number | null;
  size: number | null;
  width: number | null;
  height: number | null;
  description: string | null;
  people: { id: string; name: string }[];
  albums: { id: string; name: string }[];
}

export interface Album {
  id: string;
  name: string;
  cover: string | null;
  count: number;
  start: string | null;
  end: string | null;
  shared: boolean;
  owner?: { id: string; name: string } | null;
}

export interface AlbumMember {
  id: string;
  name: string;
  role: "owner" | "editor" | "viewer";
}

export interface Person {
  id: string;
  name: string;
}

export const thumb = (id: string, size: "thumbnail" | "preview" | "fullsize" = "thumbnail") => `/api/photos/assets/${id}/thumb?size=${size}`;
export const original = (id: string) => `/api/photos/assets/${id}/original`;
export const videoUrl = (id: string) => `/api/photos/assets/${id}/video`;
export const personThumb = (id: string) => `/api/photos/people/${id}/thumb`;

export const bucketKey = (b: string) => ["photos", "bucket", b] as const;
export const bucketsKey = ["photos", "buckets"] as const;

// The timeline includes partner photos (if switched on). Sorting out uses `useOwnBuckets`: only the user's own.
const fetchBuckets = () => api<{ bucket: string; count: number }[]>("/photos/buckets?partners=1");
const fetchBucket = (b: string) => api<Asset[]>(`/photos/bucket?partners=1&b=${encodeURIComponent(b)}`);

// ---- Device cache ---------------------------------------------------------------------
// The month list and the newest months are kept in localStorage (per user), so the photo
// timeline shows up at once on the next visit and is refreshed in the background.

const CACHED_MONTHS = 3;
const cacheKey = (userId: string) => `intersphere.photos.${userId}`;
type DeviceCache = { buckets?: { bucket: string; count: number }[]; months?: Record<string, Asset[]> };

function readCache(userId: string | undefined): DeviceCache {
  if (!userId) return {};
  try {
    return JSON.parse(localStorage.getItem(cacheKey(userId)) ?? "{}") as DeviceCache;
  } catch {
    return {};
  }
}

function writeCache(userId: string | undefined, update: (c: DeviceCache) => void) {
  if (!userId) return;
  try {
    const c = readCache(userId);
    update(c);
    const keep = new Set((c.buckets ?? []).slice(0, CACHED_MONTHS).map((b) => b.bucket));
    c.months = Object.fromEntries(Object.entries(c.months ?? {}).filter(([k]) => keep.has(k)));
    localStorage.setItem(cacheKey(userId), JSON.stringify(c));
  } catch {
    /* storage full or unavailable – the cache is only a speed-up */
  }
}

/** Takes the previews of these photos out of the service worker's cache (they went into the locked folder). */
export async function dropThumbs(ids: string[]) {
  if (!("caches" in window)) return;
  const gone = new Set(ids);
  for (const name of await caches.keys()) {
    if (!name.startsWith("intersphere-thumbs-")) continue;
    const cache = await caches.open(name);
    for (const req of await cache.keys()) if (gone.has(/\/assets\/([^/]+)\/thumb/.exec(req.url)?.[1] ?? "")) await cache.delete(req);
  }
}

export function clearPhotoCache() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("intersphere.photos.")) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}

function useUserId() {
  return useStatus().data?.user?.id;
}

export function useBuckets() {
  const uid = useUserId();
  return useQuery({
    queryKey: bucketsKey,
    queryFn: async () => {
      const data = await fetchBuckets();
      writeCache(uid, (c) => (c.buckets = data));
      return data;
    },
    initialData: () => readCache(uid).buckets,
    initialDataUpdatedAt: 0,
    staleTime: 60_000,
  });
}

export function useBucket(b: string, enabled: boolean) {
  const uid = useUserId();
  return useQuery({
    queryKey: bucketKey(b),
    queryFn: async () => {
      const data = await fetchBucket(b);
      writeCache(uid, (c) => ((c.months ??= {})[b] = data));
      return data;
    },
    initialData: () => (b ? readCache(uid).months?.[b] : undefined),
    initialDataUpdatedAt: 0,
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useOwnBuckets() {
  return useQuery({ queryKey: [...bucketsKey, "own"], queryFn: () => api<{ bucket: string; count: number }[]>("/photos/buckets"), staleTime: 60_000 });
}

export function useOwnBucket(b: string) {
  return useQuery({ enabled: !!b, queryKey: [...bucketKey(b), "own"], queryFn: () => api<Asset[]>(`/photos/bucket?b=${encodeURIComponent(b)}`), staleTime: 5 * 60_000 });
}

/** The user's Immich id, the other people on the server, and who shares their whole library with whom. */
export interface PhotoUsers {
  me: string;
  users: { id: string; name: string }[];
  /** Partners whose photos the user may see; `inTimeline`: they are mixed into the timeline. */
  from: { id: string; name: string; inTimeline: boolean }[];
  /** Partners who may see the user's photos. */
  to: { id: string; name: string }[];
}
export const photoUsersKey = ["photos", "users"] as const;

export function usePhotoUsers(enabled = true) {
  return useQuery({ enabled, queryKey: photoUsersKey, queryFn: () => api<PhotoUsers>("/photos/users"), staleTime: 10 * 60_000 });
}

/** Whether a photo belongs to the user – someone else's cannot be deleted, edited, marked or filed. */
export function useIsMine() {
  const me = usePhotoUsers().data?.me;
  return useCallback((owner: string | undefined) => !owner || !me || owner === me, [me]);
}

/**
 * Warms up the photo timeline before it is opened: page code, month list, the newest
 * months and their first thumbnails. Safe to call repeatedly.
 */
let warmed = 0;
export async function prefetchPhotos(qc: QueryClient, userId: string | undefined) {
  if (Date.now() - warmed < 60_000) return;
  warmed = Date.now();
  void import("@/pages/photos/PhotosPage").catch(() => undefined);
  try {
    const buckets = await qc.fetchQuery({
      queryKey: bucketsKey,
      queryFn: async () => {
        const data = await fetchBuckets();
        writeCache(userId, (c) => (c.buckets = data));
        return data;
      },
      staleTime: 60_000,
    });
    const months = await Promise.all(
      buckets.slice(0, 2).map((b) =>
        qc.fetchQuery({
          queryKey: bucketKey(b.bucket),
          queryFn: async () => {
            const data = await fetchBucket(b.bucket);
            writeCache(userId, (c) => ((c.months ??= {})[b.bucket] = data));
            return data;
          },
          staleTime: 5 * 60_000,
        }),
      ),
    );
    for (const a of months.flat().slice(0, 30)) {
      const img = new Image();
      img.decoding = "async";
      img.src = thumb(a.id);
    }
  } catch {
    warmed = 0;
  }
}

// ---- ThumbHash placeholders ----------------------------------------------------------

const hashUrls = new Map<string, string>();

/** Data URL of the blurred preview, memoised (decoding is cheap but tiles re-render often). */
export function placeholderUrl(hash: string | null | undefined) {
  if (!hash) return undefined;
  let url = hashUrls.get(hash);
  if (url === undefined) {
    try {
      const bin = atob(hash);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      url = thumbHashToDataURL(bytes);
    } catch {
      url = "";
    }
    if (hashUrls.size > 5000) hashUrls.clear();
    hashUrls.set(hash, url);
  }
  return url || undefined;
}

export function useMemories() {
  return useQuery({
    queryKey: ["photos", "memories", new Date().toDateString()],
    queryFn: () => api<{ year: number; assets: Asset[] }[]>("/photos/memories"),
    staleTime: 60 * 60_000,
    retry: false,
  });
}

export function useAlbums(enabled = true) {
  return useQuery({ enabled, queryKey: ["photos", "albums"], queryFn: () => api<Album[]>("/photos/albums"), staleTime: 60_000 });
}

export function useAlbum(id: string, enabled = true) {
  return useQuery({
    enabled: enabled && !!id,
    queryKey: ["photos", "album", id],
    queryFn: () => api<{ id: string; name: string; description: string; count: number; members: AlbumMember[]; assets: Asset[] }>(`/photos/albums/${id}`),
  });
}

export function usePeople() {
  return useQuery({ queryKey: ["photos", "people"], queryFn: () => api<Person[]>("/photos/people"), staleTime: 5 * 60_000 });
}

/** Everyone including hidden people, for looking after them. `like`: most similar faces first. */
export function useAllPeople(like?: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["photos", "people", "all", like ?? null],
    queryFn: () => api<(Person & { hidden: boolean })[]>(`/photos/people/all${like ? `?like=${like}` : ""}`),
    staleTime: 60_000,
  });
}

type Paged = { items: Asset[]; nextPage: number | null };

export function usePaged(key: readonly unknown[], path: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api<Paged>(`${path}${path.includes("?") ? "&" : "?"}page=${pageParam}`),
    getNextPageParam: (last) => last.nextPage ?? undefined,
    enabled,
    staleTime: 60_000,
  });
}

export function useAssetInfo(id: string | null) {
  return useQuery({ queryKey: ["photos", "asset", id], queryFn: () => api<AssetInfo>(`/photos/assets/${id}`), enabled: !!id, staleTime: 5 * 60_000 });
}

/** [id, latitude, longitude] of every photo with a place, newest first, and the map styles set in Immich. */
export interface PhotoMapData {
  points: [string, number, number][];
  styles: { light: string; dark: string };
}

export function usePhotoMap() {
  return useQuery({ queryKey: ["photos", "map"], queryFn: () => api<PhotoMapData>("/photos/map"), staleTime: 5 * 60_000 });
}

/** The photos of a stack, the top one first. */
export function useStack(id: string | undefined) {
  return useQuery({
    enabled: !!id,
    queryKey: ["photos", "stack", id],
    queryFn: () => api<{ id: string; top: string; assets: Asset[] }>(`/photos/stacks/${id}`),
    staleTime: 5 * 60_000,
  });
}

export function formatDuration(seconds: unknown) {
  const total = typeof seconds === "number" && Number.isFinite(seconds) ? Math.round(seconds) : 0;
  if (total <= 0) return "";
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

// ---- Folders (Immich tags shown as folders) -------------------------------------------

export interface PhotoFolder {
  id: string;
  name: string;
  path: string;
  /** Number of direct sub-folders. */
  folders: number;
  /** Photos including all sub-folders. */
  count: number;
  cover: string | null;
  thumbhash: string | null;
  /** Oldest and newest photo (local time), including sub-folders. */
  start: string | null;
  end: string | null;
}

export interface FolderNode {
  id: string;
  name: string;
  path: string;
  parentId: string | null;
}

export const foldersKey = ["photos", "folders"] as const;

export function useFolderTree(enabled = true) {
  return useQuery({ enabled, queryKey: [...foldersKey, "tree"], queryFn: () => api<FolderNode[]>("/photos/folders"), staleTime: 60_000 });
}

export function useRootFolders() {
  return useQuery({ queryKey: [...foldersKey, "root"], queryFn: () => api<{ folders: PhotoFolder[] }>("/photos/folders/root"), staleTime: 60_000 });
}

export function useFolder(id: string) {
  return useQuery({
    enabled: !!id,
    queryKey: [...foldersKey, "folder", id],
    queryFn: () =>
      api<{
        id: string;
        name: string;
        path: string;
        parentId: string | null;
        trail: { id: string; name: string }[];
        folders: PhotoFolder[];
        /** Albums lying in this folder (decided by their photos' tags, same rule as in Immerse). */
        albums: FolderAlbum[];
        /** The albums' folders are still being worked out on the server. */
        pending?: boolean;
      }>(`/photos/folders/${id}`),
    staleTime: 60_000,
    refetchInterval: (q) => (q.state.data?.pending ? 3000 : false),
  });
}

export type FolderAlbum = Omit<Album, "shared">;

/** Which folder each album lies in (albumId → folder). */
export function useAlbumPlacement(enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...foldersKey, "placement"],
    queryFn: () => api<{ albums: Record<string, { id: string; name: string; path: string }>; pending?: boolean }>("/photos/folders/placement"),
    staleTime: 60_000,
    refetchInterval: (q) => (q.state.data?.pending ? 3000 : false),
  });
}

export function useFolderAssets(id: string, withSubfolders: boolean) {
  return useQuery({
    enabled: !!id,
    queryKey: [...foldersKey, "assets", id, withSubfolders],
    queryFn: () => api<{ assets: Asset[]; truncated: boolean; pending?: boolean }>(`/photos/folders/${id}/assets${withSubfolders ? "?all=1" : ""}`),
    staleTime: 60_000,
    refetchInterval: (q) => (q.state.data?.pending ? 3000 : false),
  });
}
