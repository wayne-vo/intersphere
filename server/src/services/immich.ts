import { Readable } from "node:stream";
import { FormData } from "undici";
import { call, callJson, ServiceError, type Target } from "./http.js";
import type { ImmichCreds } from "./connections.js";

const S = "immich";

export function headers(creds: ImmichCreds): Record<string, string> {
  return { ...(creds.elevated ? { authorization: `Bearer ${creds.elevated}` } : { "x-api-key": creds.apiKey }), accept: "application/json" };
}

export interface Ctx {
  target: Target;
  creds: ImmichCreds;
}

export async function getMe(target: Target, creds: ImmichCreds) {
  const me = await callJson<{ id: string; email: string; name: string }>(S, target, "/api/users/me", { headers: headers(creds) });
  return { account: me.name || me.email };
}

/** Log in with email/password once and create a long-lived API key for Intersphere. */
export async function createApiKey(target: Target, email: string, password: string) {
  const login = await callJson<{ accessToken: string }>(S, target, "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const auth = { authorization: `Bearer ${login.accessToken}` };
  try {
    const key = await callJson<{ secret: string }>(S, target, "/api/api-keys", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ name: "Intersphere", permissions: ["all"] }),
    });
    return key.secret;
  } finally {
    await call(S, target, "/api/auth/logout", { method: "POST", headers: auth, raw: true }).catch(() => undefined);
  }
}

export async function stats(target: Target, creds: ImmichCreds) {
  const s = await callJson<{ images: number; videos: number; total: number }>(S, target, "/api/assets/statistics", {
    headers: headers(creds),
  });
  return { images: s.images, videos: s.videos, total: s.total };
}

// ---- Assets ---------------------------------------------------------------------

export interface Asset {
  id: string;
  type: "IMAGE" | "VIDEO";
  ratio: number;
  createdAt: string;
  /** Video length in seconds. */
  duration: number | null;
  favorite: boolean;
  /** Tiny blurred preview (base64 ThumbHash), shown until the thumbnail has loaded. */
  thumbhash?: string | null;
  /** Immich user the photo belongs to (partner photos and shared albums contain other people's). */
  owner?: string;
  /** Id of the hidden video part of a Live Photo. */
  live?: string;
  /** Top photo of a stack: only this one is in the timeline, `count` includes it. */
  stack?: { id: string; count: number };
  /** Where it was taken; only filled when a month list was asked for with `withCoordinates`. */
  geo?: { lat: number; lon: number; city: string | null; country: string | null };
}

/**
 * Immich < 3 sends durations as "H:MM:SS.ffffff" strings, Immich 3 as milliseconds (number) or null.
 */
export function toSeconds(d: unknown): number | null {
  if (d === null || d === undefined || d === "") return null;
  if (typeof d === "number") return d > 0 ? d / 1000 : null;
  if (typeof d === "string") {
    const parts = d.split(":").map(Number);
    if (parts.some((n) => Number.isNaN(n))) return null;
    const sec = parts.reduce((acc, n) => acc * 60 + n, 0);
    return sec > 0 ? sec : null;
  }
  return null;
}

interface RawAsset {
  id: string;
  type: string;
  fileCreatedAt?: string;
  localDateTime?: string;
  duration?: string | number | null;
  isFavorite?: boolean;
  exifInfo?: { exifImageWidth?: number | null; exifImageHeight?: number | null; orientation?: string | null } | null;
  thumbhash?: string | null;
  visibility?: string;
  width?: number | null;
  height?: number | null;
  ownerId?: string;
  livePhotoVideoId?: string | null;
  stack?: { id: string; assetCount?: number } | null;
}

function ratioOf(a: RawAsset) {
  const w = a.width ?? a.exifInfo?.exifImageWidth ?? 0;
  const h = a.height ?? a.exifInfo?.exifImageHeight ?? 0;
  if (!w || !h) return 1;
  const rotated = ["5", "6", "7", "8"].includes(String(a.exifInfo?.orientation ?? ""));
  return rotated ? h / w : w / h;
}

export function toAsset(a: RawAsset): Asset {
  return {
    id: a.id,
    type: a.type === "VIDEO" ? "VIDEO" : "IMAGE",
    ratio: ratioOf(a),
    createdAt: a.localDateTime ?? a.fileCreatedAt ?? "",
    duration: toSeconds(a.duration),
    favorite: !!a.isFavorite,
    thumbhash: a.thumbhash ?? null,
    ...extras(a.ownerId, a.livePhotoVideoId, a.stack ? [a.stack.id, a.stack.assetCount ?? 0] : null),
  };
}

/** Optional fields are left out when empty: month lists have thousands of entries. */
function extras(owner?: string | null, live?: string | null, stack?: [string, string | number] | null) {
  return {
    ...(owner ? { owner } : {}),
    ...(live ? { live } : {}),
    ...(stack && Number(stack[1]) > 1 ? { stack: { id: stack[0], count: Number(stack[1]) } } : {}),
  };
}

function geoOf(lat?: number | null, lon?: number | null, city?: string | null, country?: string | null) {
  return lat == null || lon == null ? {} : { geo: { lat, lon, city: city ?? null, country: country ?? null } };
}

/** Which photos a month list covers: the timeline, or e.g. `{ isTrashed: "true" }` for the trash. */
export type BucketView = Record<string, string>;
export const TIMELINE: BucketView = { visibility: "timeline", withPartners: "false", withStacked: "true" };
/**
 * The timeline with the photos of partners the user has switched on for it in Immich. Not the default:
 * sorting out must never offer someone else's photos.
 */
export const WITH_PARTNERS: BucketView = { ...TIMELINE, withPartners: "true" };

/** Months with photos, newest first. */
export async function buckets(ctx: Ctx, view: BucketView = TIMELINE) {
  const res = await callJson<{ timeBucket: string; count: number }[]>(
    S,
    ctx.target,
    `/api/timeline/buckets?${new URLSearchParams({ size: "MONTH", ...view })}`,
    { headers: headers(ctx.creds) },
  );
  return res.map((b) => ({ bucket: b.timeBucket, count: b.count }));
}

function localTime(utc: string, offsetHours: number | undefined) {
  const ts = Date.parse(utc);
  if (!offsetHours || !Number.isFinite(ts)) return utc;
  return new Date(ts + offsetHours * 3600_000).toISOString();
}

/**
 * Assets of one month. Immich ≥ 1.134 answers with column arrays, older versions with objects.
 */
export async function bucket(ctx: Ctx, timeBucket: string, view: BucketView = TIMELINE): Promise<Asset[]> {
  const p = new URLSearchParams({ timeBucket, size: "MONTH", ...view });
  const res = await callJson<unknown>(S, ctx.target, `/api/timeline/bucket?${p}`, { headers: headers(ctx.creds) });
  if (Array.isArray(res)) return (res as RawAsset[]).map(toAsset);
  const c = res as {
    id: string[];
    isImage: boolean[];
    ratio: number[];
    fileCreatedAt: string[];
    localOffsetHours?: number[];
    duration?: (string | number | null)[];
    isFavorite: boolean[];
    thumbhash?: (string | null)[];
    ownerId?: string[];
    livePhotoVideoId?: (string | null)[];
    stack?: ([string, string] | null)[];
    latitude?: (number | null)[];
    longitude?: (number | null)[];
    city?: (string | null)[];
    country?: (string | null)[];
  };
  if (!c || !Array.isArray(c.id)) return [];
  return c.id.map((id, i) => ({
    id,
    type: c.isImage[i] ? "IMAGE" : "VIDEO",
    ratio: c.ratio?.[i] || 1,
    // Local wall time expressed as UTC (like localDateTime in the old format), so days group correctly.
    createdAt: localTime(c.fileCreatedAt[i], c.localOffsetHours?.[i]),
    duration: toSeconds(c.duration?.[i]),
    favorite: !!c.isFavorite?.[i],
    thumbhash: c.thumbhash?.[i] ?? null,
    ...extras(c.ownerId?.[i], c.livePhotoVideoId?.[i], c.stack?.[i]),
    ...geoOf(c.latitude?.[i], c.longitude?.[i], c.city?.[i], c.country?.[i]),
  }));
}

export async function assetInfo(ctx: Ctx, id: string) {
  const a = await callJson<
    RawAsset & {
      originalFileName: string;
      originalMimeType?: string;
      exifInfo?: {
        make?: string | null;
        model?: string | null;
        lensModel?: string | null;
        fNumber?: number | null;
        exposureTime?: string | null;
        iso?: number | null;
        focalLength?: number | null;
        city?: string | null;
        state?: string | null;
        country?: string | null;
        latitude?: number | null;
        longitude?: number | null;
        fileSizeInByte?: number | null;
        exifImageWidth?: number | null;
        exifImageHeight?: number | null;
        description?: string | null;
      } | null;
      people?: { id: string; name: string }[];
    }
  >(S, ctx.target, `/api/assets/${encodeURIComponent(id)}`, { headers: headers(ctx.creds) });
  // Albums that contain the asset (info panel); an older Immich without the filter just yields none.
  const inAlbums = await callJson<{ id: string; albumName: string }[]>(S, ctx.target, `/api/albums?assetId=${encodeURIComponent(id)}`, { headers: headers(ctx.creds) }).catch(
    () => [],
  );
  const e = a.exifInfo ?? {};
  return {
    ...toAsset(a),
    fileName: a.originalFileName,
    mime: a.originalMimeType ?? null,
    camera: [e.make, e.model].filter(Boolean).join(" ") || null,
    lens: e.lensModel ?? null,
    exposure: [e.fNumber ? `ƒ/${e.fNumber}` : null, e.exposureTime ? `${e.exposureTime}s` : null, e.iso ? `ISO ${e.iso}` : null, e.focalLength ? `${e.focalLength} mm` : null]
      .filter(Boolean)
      .join(" · "),
    place: [e.city, e.state, e.country].filter(Boolean).join(", ") || null,
    lat: e.latitude ?? null,
    lon: e.longitude ?? null,
    size: e.fileSizeInByte ?? null,
    width: e.exifImageWidth ?? null,
    height: e.exifImageHeight ?? null,
    description: e.description ?? null,
    people: (a.people ?? []).filter((p) => p.name).map((p) => ({ id: p.id, name: p.name })),
    albums: (Array.isArray(inAlbums) ? inAlbums : []).map((x) => ({ id: x.id, name: x.albumName })),
  };
}

// ---- Map ------------------------------------------------------------------------------

/** Where photos were taken, newest first, as short rows [id, latitude, longitude] – there can be tens of thousands. */
export async function mapPoints(ctx: Ctx): Promise<[string, number, number][]> {
  // Immich's map knows no per-partner switch: partners are left out until at least one is shown in the timeline.
  const from = await callJson<{ inTimeline?: boolean }[]>(S, ctx.target, "/api/partners?direction=shared-with", { headers: headers(ctx.creds) }).catch(() => []);
  const partners = from.some((p) => p.inTimeline);
  const res = await callJson<{ id: string; lat: number; lon: number }[]>(S, ctx.target, `/api/map/markers?withPartners=${partners}&withSharedAlbums=true`, {
    headers: headers(ctx.creds),
    timeoutMs: 60000,
  });
  return res.map((m) => [m.id, Math.round(m.lat * 1e5) / 1e5, Math.round(m.lon * 1e5) / 1e5]);
}

/** The map style the admin has set in Immich (its own free tile server unless changed). */
export async function mapStyles(ctx: Ctx) {
  const cfg = await callJson<{ mapLightStyleUrl?: string; mapDarkStyleUrl?: string }>(S, ctx.target, "/api/server/config", { headers: headers(ctx.creds) }).catch(() => null);
  return {
    light: cfg?.mapLightStyleUrl || "https://tiles.immich.cloud/v1/style/light.json",
    dark: cfg?.mapDarkStyleUrl || "https://tiles.immich.cloud/v1/style/dark.json",
  };
}

/** Details of single photos in the given order; ones that are gone are left out. */
export async function assetsById(ctx: Ctx, ids: string[]): Promise<Asset[]> {
  const out: (Asset | null)[] = new Array(ids.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const i = next++;
      try {
        out[i] = toAsset(await callJson<RawAsset>(S, ctx.target, `/api/assets/${encodeURIComponent(ids[i])}`, { headers: headers(ctx.creds) }));
      } catch (err) {
        // Immich answers 400 for a photo that no longer exists.
        if (!(err instanceof ServiceError) || ![400, 403, 404].includes(err.status ?? 0)) throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return out.filter((a) => a !== null);
}

// ---- Stacks ---------------------------------------------------------------------------

/** All photos of a stack, the top one first, then in the order they were taken. */
export async function stack(ctx: Ctx, id: string) {
  const s = await callJson<{ id: string; primaryAssetId: string; assets: RawAsset[] }>(S, ctx.target, `/api/stacks/${encodeURIComponent(id)}`, { headers: headers(ctx.creds) });
  const top = (a: Asset) => (a.id === s.primaryAssetId ? 0 : 1);
  return { id: s.id, top: s.primaryAssetId, assets: s.assets.map(toAsset).sort((a, b) => top(a) - top(b) || a.createdAt.localeCompare(b.createdAt)) };
}

/** Chooses the photo that stands for the stack in the timeline. */
export async function setStackTop(ctx: Ctx, id: string, assetId: string) {
  await call(S, ctx.target, `/api/stacks/${encodeURIComponent(id)}`, { method: "PUT", headers: json(ctx), body: JSON.stringify({ primaryAssetId: assetId }) });
}

export async function setFavorite(ctx: Ctx, ids: string[], favorite: boolean) {
  await call(S, ctx.target, "/api/assets", {
    method: "PUT",
    headers: { ...headers(ctx.creds), "content-type": "application/json" },
    body: JSON.stringify({ ids, isFavorite: favorite }),
  });
}

// ---- Albums & people ---------------------------------------------------------------

interface RawUser {
  id: string;
  name: string;
  email: string;
}

interface AlbumPeople {
  /** Immich < 3 names the owner here, Immich 3 lists them in `albumUsers` with the role "owner". */
  owner?: RawUser;
  albumUsers?: { user: RawUser; role: string }[];
}

export type AlbumRole = "owner" | "editor" | "viewer";

const person = (u: RawUser) => ({ id: u.id, name: u.name || u.email });

/** Everyone who can see an album, the owner first. */
function albumMembers(a: AlbumPeople): { id: string; name: string; role: AlbumRole }[] {
  const others = (a.albumUsers ?? []).filter((m) => m.role !== "owner" && m.user.id !== a.owner?.id);
  const owner = a.owner ?? a.albumUsers?.find((m) => m.role === "owner")?.user;
  return [...(owner ? [{ ...person(owner), role: "owner" as const }] : []), ...others.map((m) => ({ ...person(m.user), role: m.role === "editor" ? ("editor" as const) : ("viewer" as const) }))];
}

export async function albums(ctx: Ctx) {
  type Raw = AlbumPeople & {
    id: string;
    albumName: string;
    albumThumbnailAssetId: string | null;
    assetCount: number;
    startDate?: string;
    endDate?: string;
    shared?: boolean;
    isShared?: boolean;
    updatedAt: string;
  };
  const res = await callJson<Raw[]>(S, ctx.target, "/api/albums", { headers: headers(ctx.creds) });
  // Immich < 3 answers with the user's own albums only; the ones shared with them are a separate list.
  if (!res.some((a) => a.albumUsers?.some((m) => m.role === "owner"))) {
    const shared = await callJson<Raw[]>(S, ctx.target, "/api/albums?shared=true", { headers: headers(ctx.creds) }).catch(() => []);
    const known = new Set(res.map((a) => a.id));
    res.push(...shared.filter((a) => !known.has(a.id)));
  }
  return res
    .map((a) => ({
      id: a.id,
      name: a.albumName,
      cover: a.albumThumbnailAssetId,
      count: a.assetCount,
      start: a.startDate ?? null,
      end: a.endDate ?? null,
      shared: !!(a.isShared ?? a.shared),
      updatedAt: a.updatedAt,
      owner: albumMembers(a).find((m) => m.role === "owner") ?? null,
    }))
    .sort((a, b) => (b.end ?? b.updatedAt).localeCompare(a.end ?? a.updatedAt));
}

export async function album(ctx: Ctx, id: string) {
  const a = await callJson<AlbumPeople & { id: string; albumName: string; description?: string; assetCount: number; assets?: RawAsset[] }>(
    S,
    ctx.target,
    `/api/albums/${encodeURIComponent(id)}?withoutAssets=false`,
    { headers: headers(ctx.creds) },
  );
  let raw = a.assets;
  // Immich 3 no longer embeds the assets; they come from the metadata search.
  if (!raw) {
    raw = [];
    for (let page = 1; page <= 20; page++) {
      // Archived photos stay in their albums, like in Immich. Hidden ones are the video halves of live photos.
      const res = await searchMetadata(ctx, { albumIds: [id], visibility: undefined }, page, 250);
      raw.push(...res.assets.items.filter((x) => x.visibility !== "hidden"));
      if (!res.assets.nextPage) break;
    }
  }
  const assets = raw.map(toAsset).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  return { id: a.id, name: a.albumName, description: a.description ?? "", count: a.assetCount, members: albumMembers(a), assets };
}

const json = (ctx: Ctx) => ({ ...headers(ctx.creds), "content-type": "application/json" });

export async function createAlbum(ctx: Ctx, name: string, assetIds: string[] = []) {
  const a = await callJson<{ id: string; albumName: string }>(S, ctx.target, "/api/albums", {
    method: "POST",
    headers: json(ctx),
    body: JSON.stringify({ albumName: name, assetIds }),
  });
  return { id: a.id, name: a.albumName };
}

export async function updateAlbum(ctx: Ctx, id: string, patch: { name?: string; description?: string }) {
  await callJson(S, ctx.target, `/api/albums/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: json(ctx),
    body: JSON.stringify({ ...(patch.name !== undefined ? { albumName: patch.name } : {}), ...(patch.description !== undefined ? { description: patch.description } : {}) }),
  });
}

// ---- Sharing with other Immich users ----------------------------------------------------

/** Lets another Immich user see an album (viewer) or also add photos (editor); changes the role if they already can. */
export async function setAlbumMember(ctx: Ctx, id: string, userId: string, role: "editor" | "viewer") {
  const base = `/api/albums/${encodeURIComponent(id)}`;
  const isMember = albumMembers(await callJson<AlbumPeople>(S, ctx.target, `${base}?withoutAssets=true`, { headers: headers(ctx.creds) })).some((m) => m.id === userId);
  if (isMember) await call(S, ctx.target, `${base}/user/${encodeURIComponent(userId)}`, { method: "PUT", headers: json(ctx), body: JSON.stringify({ role }) });
  else await call(S, ctx.target, `${base}/users`, { method: "PUT", headers: json(ctx), body: JSON.stringify({ albumUsers: [{ userId, role }] }) });
}

/** Ends the sharing with one user; `"me"` leaves an album of someone else. */
export async function removeAlbumMember(ctx: Ctx, id: string, userId: string) {
  await call(S, ctx.target, `/api/albums/${encodeURIComponent(id)}/user/${encodeURIComponent(userId)}`, { method: "DELETE", headers: headers(ctx.creds) });
}

/**
 * The user themselves, the other people on this Immich server, and the partners: `from` share their photos with
 * the user, `to` see the user's. A server with "public users" off only names the user – then partners remain.
 */
export async function peopleOnServer(ctx: Ctx) {
  const get = <T>(path: string) => callJson<T>(S, ctx.target, path, { headers: headers(ctx.creds) });
  const [me, users, from, to] = await Promise.all([
    get<RawUser>("/api/users/me"),
    get<RawUser[]>("/api/users").catch(() => [] as RawUser[]),
    get<(RawUser & { inTimeline?: boolean })[]>("/api/partners?direction=shared-with"),
    get<RawUser[]>("/api/partners?direction=shared-by"),
  ]);
  const others = new Map([...users, ...from, ...to].filter((u) => u.id !== me.id).map((u) => [u.id, person(u)]));
  return {
    me: me.id,
    users: [...others.values()].sort((a, b) => a.name.localeCompare(b.name)),
    from: from.map((p) => ({ ...person(p), inTimeline: !!p.inTimeline })),
    to: to.map(person),
  };
}

/** Shows or hides a partner's photos in the user's own timeline (the same switch as in Immich). */
export async function setPartnerInTimeline(ctx: Ctx, partnerId: string, inTimeline: boolean) {
  await call(S, ctx.target, `/api/partners/${encodeURIComponent(partnerId)}`, { method: "PUT", headers: json(ctx), body: JSON.stringify({ inTimeline }) });
}

/** Shares the user's whole library with another user (or ends that). */
export async function setPartnerAccess(ctx: Ctx, userId: string, allowed: boolean) {
  const one = `/api/partners/${encodeURIComponent(userId)}`;
  if (!allowed) return void (await call(S, ctx.target, one, { method: "DELETE", headers: headers(ctx.creds) }));
  const res = await call(S, ctx.target, "/api/partners", { method: "POST", headers: json(ctx), body: JSON.stringify({ sharedWithId: userId }), raw: true });
  // Immich < 3 may only know the address with the id in it.
  if (res.status === 404 || res.status === 405) await call(S, ctx.target, one, { method: "POST", headers: headers(ctx.creds) });
  else if (!res.ok) throw new ServiceError(res.status === 401 ? "unauthorized" : res.status === 403 ? "forbidden" : "bad_response", S, `HTTP ${res.status}`, res.status);
}

/** Deletes only the album; the photos stay. */
export async function deleteAlbum(ctx: Ctx, id: string) {
  await call(S, ctx.target, `/api/albums/${encodeURIComponent(id)}`, { method: "DELETE", headers: headers(ctx.creds) });
}

export async function removeFromAlbum(ctx: Ctx, id: string, ids: string[]) {
  await call(S, ctx.target, `/api/albums/${encodeURIComponent(id)}/assets`, { method: "DELETE", headers: json(ctx), body: JSON.stringify({ ids }) });
}

/** Moves photos to Immich's trash (restorable there). */
export async function trashAssets(ctx: Ctx, ids: string[]) {
  await call(S, ctx.target, "/api/assets", { method: "DELETE", headers: json(ctx), body: JSON.stringify({ ids, force: false }) });
}

/** Takes photos back out of Immich's trash (albums, tags and favourites are still there). */
export async function restoreAssets(ctx: Ctx, ids: string[]) {
  await call(S, ctx.target, "/api/trash/restore/assets", { method: "POST", headers: json(ctx), body: JSON.stringify({ ids }) });
}

/**
 * Trashes photos and returns the ones Immich refused. One photo the user may not delete (someone else's in a
 * shared album) makes Immich reject the whole request – then they go one by one.
 */
export async function trashEach(ctx: Ctx, ids: string[]): Promise<string[]> {
  const refused = (err: unknown) => err instanceof ServiceError && [400, 403, 404].includes(err.status ?? 0);
  try {
    await trashAssets(ctx, ids);
    return [];
  } catch (err) {
    if (!refused(err)) throw err;
  }
  const failed: string[] = [];
  for (const id of ids) {
    try {
      await trashAssets(ctx, [id]);
    } catch (err) {
      if (!refused(err)) throw err;
      failed.push(id);
    }
  }
  return failed;
}

/** Public link to photos or an album, served by Immich itself (/share/<key>). */
export async function createShareLink(
  ctx: Ctx,
  opts: { assetIds?: string[]; albumId?: string; expiresAt?: string | null; allowDownload: boolean; password?: string; description?: string },
) {
  const res = await callJson<{ id: string; key: string }>(S, ctx.target, "/api/shared-links", {
    method: "POST",
    headers: json(ctx),
    body: JSON.stringify({
      type: opts.albumId ? "ALBUM" : "INDIVIDUAL",
      ...(opts.albumId ? { albumId: opts.albumId } : { assetIds: opts.assetIds }),
      allowDownload: opts.allowDownload,
      allowUpload: false,
      showMetadata: true,
      expiresAt: opts.expiresAt ?? null,
      ...(opts.password ? { password: opts.password } : {}),
      ...(opts.description ? { description: opts.description } : {}),
    }),
  });
  return { id: res.id, key: res.key };
}

export async function people(ctx: Ctx) {
  const res = await callJson<{ people: { id: string; name: string; isHidden: boolean }[] }>(S, ctx.target, "/api/people?withHidden=false&size=500", {
    headers: headers(ctx.creds),
  });
  return res.people.filter((p) => !p.isHidden).map((p) => ({ id: p.id, name: p.name }));
}

export interface SearchResult {
  assets: { items: RawAsset[]; nextPage: string | null };
}

/** Immich 3 searches every visibility unless told otherwise; Intersphere shows the timeline only. */
export async function searchMetadata(ctx: Ctx, filter: Record<string, unknown>, page: number, size = 120) {
  return callJson<SearchResult>(S, ctx.target, "/api/search/metadata", {
    method: "POST",
    headers: { ...headers(ctx.creds), "content-type": "application/json" },
    body: JSON.stringify({ page, size, order: "desc", withExif: true, visibility: "timeline", ...filter }),
  });
}

/** Ids of all photos and videos matching a search, whatever their visibility (archived ones too). */
export async function searchIds(ctx: Ctx, filter: Record<string, unknown>, limit = 100_000): Promise<string[]> {
  const out: string[] = [];
  for (let page = 1; out.length < limit; page++) {
    const res = await callJson<SearchResult>(S, ctx.target, "/api/search/metadata", {
      method: "POST",
      headers: { ...headers(ctx.creds), "content-type": "application/json" },
      body: JSON.stringify({ page, size: 1000, ...filter }),
    });
    for (const a of res.assets?.items ?? []) out.push(a.id);
    if (!res.assets?.nextPage) break;
  }
  return out;
}

export const paged = (res: SearchResult) => ({
  items: (res.assets?.items ?? []).map(toAsset),
  nextPage: res.assets?.nextPage ? Number(res.assets.nextPage) : null,
});

export async function personAssets(ctx: Ctx, personId: string, page: number) {
  return paged(await searchMetadata(ctx, { personIds: [personId] }, page));
}

export async function favoriteAssets(ctx: Ctx, page: number) {
  return paged(await searchMetadata(ctx, { isFavorite: true }, page));
}

export async function smartSearch(ctx: Ctx, query: string, page: number) {
  const res = await callJson<SearchResult>(S, ctx.target, "/api/search/smart", {
    method: "POST",
    headers: { ...headers(ctx.creds), "content-type": "application/json" },
    body: JSON.stringify({ query, page, size: 100, withExif: true, visibility: "timeline" }),
  });
  return paged(res);
}

/**
 * Photos that look like paper: CLIP search for a few kinds of documents. Immich returns no
 * scores, so only the best-ranked hits of each query count; an asset that several queries
 * find ranks higher. Videos are skipped.
 */
const DOC_QUERIES = ["photo of a printed document page", "a shop receipt", "a letter on paper", "an invoice", "a filled out paper form", "screenshot of text"];
const DOC_TOP = 30;
/** One top-ranked hit, or the same photo found by several queries. Lower hits are guesses. */
const DOC_MIN_SCORE = 30;

export async function documentCandidates(ctx: Ctx) {
  const lists = await Promise.all(
    DOC_QUERIES.map((query) =>
      callJson<SearchResult>(S, ctx.target, "/api/search/smart", {
        method: "POST",
        headers: { ...headers(ctx.creds), "content-type": "application/json" },
        body: JSON.stringify({ query, page: 1, size: DOC_TOP, visibility: "timeline", type: "IMAGE" }),
      })
        .then((r) => (r.assets?.items ?? []).filter((a) => a.type !== "VIDEO"))
        .catch(() => [] as RawAsset[]),
    ),
  );
  const score = new Map<string, { a: RawAsset; s: number }>();
  for (const list of lists) {
    list.forEach((a, rank) => {
      const cur = score.get(a.id);
      const s = DOC_TOP - rank;
      if (cur) cur.s += s;
      else score.set(a.id, { a, s });
    });
  }
  return [...score.values()]
    .filter((x) => x.s >= DOC_MIN_SCORE)
    .sort((x, y) => y.s - x.s)
    .map((x) => toAsset(x.a));
}

/** The picture as a file Paperless can read: the original for JPEG/PNG/TIFF/WebP/GIF/PDF, otherwise Immich's full-size JPEG. */
export async function documentFile(ctx: Ctx, id: string) {
  const info = await callJson<{ originalFileName: string; originalMimeType?: string; type: string }>(S, ctx.target, `/api/assets/${encodeURIComponent(id)}`, {
    headers: headers(ctx.creds),
  });
  if (info.type === "VIDEO") throw new ServiceError("invalid", S, "not_image");
  const mime = info.originalMimeType ?? "";
  const readable = /^(image\/(jpeg|png|tiff|webp|gif)|application\/pdf)$/.test(mime);
  const path = readable ? `/api/assets/${encodeURIComponent(id)}/original` : `/api/assets/${encodeURIComponent(id)}/thumbnail?size=fullsize`;
  const res = await call(S, ctx.target, path, { headers: { ...headers(ctx.creds), accept: "*/*" }, raw: true, timeoutMs: 120000 });
  if (!res.ok) throw new ServiceError("bad_response", S, `HTTP ${res.status}`, res.status);
  const data = Buffer.from(await res.arrayBuffer());
  const type = readable ? mime : (res.headers.get("content-type") ?? "image/jpeg");
  const base = info.originalFileName.replace(/\.[^.]+$/, "");
  const ext = readable ? "" : type.includes("webp") ? ".webp" : ".jpg";
  return { name: readable ? info.originalFileName : base + ext, type, data };
}

/** Text Immich found in the picture (≥ 2.2, when text recognition is on), corners as parts of its width and height. */
export async function photoText(ctx: Ctx, id: string) {
  type Raw = { text: string; textScore?: number } & Record<`${"x" | "y"}${1 | 2 | 3 | 4}`, number>;
  const rows = await callJson<Raw[]>(S, ctx.target, `/api/assets/${encodeURIComponent(id)}/ocr`, { headers: headers(ctx.creds) }).catch((err: unknown) => {
    // Older Immich, or an API key without this right: just no text.
    if (err instanceof ServiceError && ["not_found", "forbidden"].includes(err.code)) return [];
    throw err;
  });
  return rows.filter((r) => r.text?.trim()).map((r) => ({ text: r.text.trim(), box: [r.x1, r.y1, r.x2, r.y2, r.x3, r.y3, r.x4, r.y4] }));
}

// ---- Upload ----------------------------------------------------------------------

/** Uploads one file. Immich answers "duplicate" if it already has the same content. */
export async function upload(ctx: Ctx, file: { name: string; type: string; data: Buffer; mtime: number }) {
  const when = new Date(file.mtime || Date.now()).toISOString();
  const form = new FormData();
  form.append("deviceAssetId", `intersphere-${file.name}-${file.mtime}-${file.data.length}`);
  form.append("deviceId", "Intersphere");
  form.append("fileCreatedAt", when);
  form.append("fileModifiedAt", when);
  form.append("filename", file.name);
  form.append("assetData", new Blob([new Uint8Array(file.data)], { type: file.type || "application/octet-stream" }), file.name);
  const res = await call(S, ctx.target, "/api/assets", {
    method: "POST",
    headers: headers(ctx.creds),
    body: form,
    raw: true,
    timeoutMs: 600000,
  });
  const text = await res.text();
  if (!res.ok) throw new ServiceError("bad_response", S, text.slice(0, 200) || `HTTP ${res.status}`, res.status);
  const body = JSON.parse(text) as { id: string; status?: string; duplicate?: boolean };
  return { id: body.id, duplicate: body.status === "duplicate" || !!body.duplicate };
}

/**
 * Uploads a file streamed from the browser without holding it in memory: the multipart body
 * is put together around the incoming stream.
 */
export async function uploadStream(
  ctx: Ctx,
  file: { name: string; type: string; size: number; mtime: number; stream: AsyncIterable<Uint8Array> },
) {
  const when = new Date(file.mtime || Date.now()).toISOString();
  const boundary = `----intersphere${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const safeName = file.name.replace(/["\r\n]/g, "_");
  const field = (name: string, value: string) => `--${boundary}\r\ncontent-disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
  const head =
    field("deviceAssetId", `intersphere-${safeName}-${file.mtime}-${file.size}`) +
    field("deviceId", "Intersphere") +
    field("fileCreatedAt", when) +
    field("fileModifiedAt", when) +
    field("filename", safeName) +
    `--${boundary}\r\ncontent-disposition: form-data; name="assetData"; filename="${safeName}"\r\ncontent-type: ${file.type || "application/octet-stream"}\r\n\r\n`;
  const tail = `\r\n--${boundary}--\r\n`;
  const enc = new TextEncoder();
  const headBytes = enc.encode(head);
  const tailBytes = enc.encode(tail);
  let sent = 0;
  async function* body() {
    yield headBytes;
    for await (const chunk of file.stream) {
      sent += chunk.byteLength;
      yield chunk;
    }
    yield tailBytes;
  }
  const res = await call(S, ctx.target, "/api/assets", {
    method: "POST",
    headers: {
      ...headers(ctx.creds),
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "content-length": String(headBytes.length + file.size + tailBytes.length),
    },
    body: Readable.toWeb(Readable.from(body())) as never,
    duplex: "half",
    raw: true,
    timeoutMs: 60 * 60 * 1000,
  } as never);
  const text = await res.text();
  if (!res.ok) throw new ServiceError("bad_response", S, text.slice(0, 200) || `HTTP ${res.status}`, res.status);
  if (sent !== file.size) throw new ServiceError("invalid", S, "size_mismatch");
  const json = JSON.parse(text) as { id: string; status?: string; duplicate?: boolean };
  return { id: json.id, duplicate: json.status === "duplicate" || !!json.duplicate };
}

export async function addToAlbum(ctx: Ctx, albumId: string, ids: string[]) {
  await call(S, ctx.target, `/api/albums/${encodeURIComponent(albumId)}/assets`, {
    method: "PUT",
    headers: { ...headers(ctx.creds), "content-type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

// ---- Memories ("An diesem Tag") ---------------------------------------------------------

export interface Memory {
  year: number;
  assets: Asset[];
}

/** Photos from this day in earlier years. /memories exists since 1.124; older servers have memory-lane. */
export async function memories(ctx: Ctx): Promise<Memory[]> {
  const now = new Date();
  try {
    const res = await callJson<{ type?: string; data?: { year?: number }; assets?: RawAsset[]; isSaved?: boolean }[]>(
      S,
      ctx.target,
      // Just the date: Immich 3 rejects a date with a time.
      `/api/memories?for=${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
      { headers: headers(ctx.creds) },
    );
    return res
      .filter((m) => (m.type ?? "on_this_day") === "on_this_day" && m.data?.year && m.assets?.length)
      .map((m) => ({ year: m.data!.year!, assets: m.assets!.map(toAsset) }))
      .sort((a, b) => b.year - a.year);
  } catch (err) {
    if (!(err instanceof ServiceError) || (err.code !== "not_found" && err.code !== "bad_response")) throw err;
    const lane = await callJson<{ yearsAgo: number; assets: RawAsset[] }[]>(
      S,
      ctx.target,
      `/api/assets/memory-lane?day=${now.getDate()}&month=${now.getMonth() + 1}`,
      { headers: headers(ctx.creds) },
    );
    return lane.filter((m) => m.assets?.length).map((m) => ({ year: now.getFullYear() - m.yearsAgo, assets: m.assets.map(toAsset) }));
  }
}


// ---- Folders (Immich tags) ------------------------------------------------------------
// Immich has no folders. Intersphere shows the tag tree as folders: a tag "Urlaub/2019/Rom"
// is the folder Rom inside 2019 inside Urlaub. Immich's search by tag also returns the
// photos of all sub-tags, so the photos "directly in a folder" are its own minus those of
// its children.

export interface Tag {
  id: string;
  name: string;
  /** Full path, e.g. "Urlaub/2019/Rom". */
  value: string;
  parentId: string | null;
}

export async function tags(ctx: Ctx): Promise<Tag[]> {
  const res = await callJson<{ id: string; name: string; value: string; parentId?: string | null }[]>(S, ctx.target, "/api/tags", { headers: headers(ctx.creds) });
  return res.map((t) => ({ id: t.id, name: t.name, value: t.value, parentId: t.parentId ?? null }));
}

/** Every photo of a tag including its sub-tags, newest first (at most `limit`). */
export async function tagAssetsAll(ctx: Ctx, tagId: string, limit = 5000): Promise<{ assets: Asset[]; truncated: boolean }> {
  const out: Asset[] = [];
  for (let page = 1; ; page++) {
    const res = await searchMetadata(ctx, { tagIds: [tagId] }, page, 1000);
    out.push(...(res.assets?.items ?? []).map(toAsset));
    if (!res.assets?.nextPage) return { assets: out, truncated: false };
    if (out.length >= limit) return { assets: out.slice(0, limit), truncated: true };
  }
}

/** Number of photos of a tag including sub-tags, the newest one as cover, and the period they span. */
export async function tagSummary(
  ctx: Ctx,
  tagId: string,
): Promise<{ count: number; cover: string | null; thumbhash: string | null; start: string | null; end: string | null }> {
  const [first, last, stats] = await Promise.all([
    searchMetadata(ctx, { tagIds: [tagId] }, 1, 1),
    searchMetadata(ctx, { tagIds: [tagId], order: "asc" }, 1, 1).catch(() => null),
    callJson<{ total: number }>(S, ctx.target, "/api/search/statistics", {
      method: "POST",
      headers: json(ctx),
      body: JSON.stringify({ tagIds: [tagId], visibility: "timeline" }),
    }).catch(() => null),
  ]);
  const top = first.assets?.items?.[0];
  if (!top) return { count: 0, cover: null, thumbhash: null, start: null, end: null };
  const oldest = last?.assets?.items?.[0];
  return {
    count: stats?.total ?? 0,
    cover: top.id,
    thumbhash: top.thumbhash ?? null,
    end: toAsset(top).createdAt || null,
    start: oldest ? toAsset(oldest).createdAt || null : null,
  };
}

export async function createTag(ctx: Ctx, name: string, parentId: string | null): Promise<Tag> {
  const res = await call(S, ctx.target, "/api/tags", {
    method: "POST",
    headers: json(ctx),
    body: JSON.stringify({ name, ...(parentId ? { parentId } : {}) }),
    raw: true,
  });
  if (res.status === 400 || res.status === 409) {
    const text = await res.text().catch(() => "");
    if (/exist|duplicate|unique/i.test(text)) throw new ServiceError("conflict", S, "folder_exists", 409);
    throw new ServiceError("bad_response", S, text.slice(0, 200), res.status);
  }
  if (res.status === 401) throw new ServiceError("unauthorized", S, undefined, 401);
  if (res.status === 403) throw new ServiceError("forbidden", S, undefined, 403);
  if (res.status >= 400) throw new ServiceError("bad_response", S, `HTTP ${res.status}`, res.status);
  const t = (await res.json()) as { id: string; name: string; value: string; parentId?: string | null };
  return { id: t.id, name: t.name, value: t.value, parentId: t.parentId ?? null };
}

/** Deletes a tag and its sub-tags; the photos stay. */
export async function deleteTag(ctx: Ctx, id: string) {
  await call(S, ctx.target, `/api/tags/${encodeURIComponent(id)}`, { method: "DELETE", headers: headers(ctx.creds) });
}

export async function tagAssets(ctx: Ctx, tagId: string, ids: string[]) {
  for (let i = 0; i < ids.length; i += 1000) {
    await call(S, ctx.target, `/api/tags/${encodeURIComponent(tagId)}/assets`, { method: "PUT", headers: json(ctx), body: JSON.stringify({ ids: ids.slice(i, i + 1000) }) });
  }
}

export async function untagAssets(ctx: Ctx, tagId: string, ids: string[]) {
  for (let i = 0; i < ids.length; i += 1000) {
    await call(S, ctx.target, `/api/tags/${encodeURIComponent(tagId)}/assets`, { method: "DELETE", headers: json(ctx), body: JSON.stringify({ ids: ids.slice(i, i + 1000) }) });
  }
}
