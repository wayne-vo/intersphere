import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface Asset {
  id: string;
  type: "IMAGE" | "VIDEO";
  ratio: number;
  createdAt: string;
  /** Seconds. */
  duration: number | null;
  favorite: boolean;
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
}

export interface Album {
  id: string;
  name: string;
  cover: string | null;
  count: number;
  start: string | null;
  end: string | null;
  shared: boolean;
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

export function useBuckets() {
  return useQuery({ queryKey: ["photos", "buckets"], queryFn: () => api<{ bucket: string; count: number }[]>("/photos/buckets"), staleTime: 60_000 });
}

export function useBucket(b: string, enabled: boolean) {
  return useQuery({
    queryKey: bucketKey(b),
    queryFn: () => api<Asset[]>(`/photos/bucket?b=${encodeURIComponent(b)}`),
    enabled,
    staleTime: 5 * 60_000,
  });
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
    queryFn: () => api<{ id: string; name: string; description: string; count: number; assets: Asset[] }>(`/photos/albums/${id}`),
  });
}

export function usePeople() {
  return useQuery({ queryKey: ["photos", "people"], queryFn: () => api<Person[]>("/photos/people"), staleTime: 5 * 60_000 });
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

export function formatDuration(seconds: unknown) {
  const total = typeof seconds === "number" && Number.isFinite(seconds) ? Math.round(seconds) : 0;
  if (total <= 0) return "";
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
