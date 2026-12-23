import { callJson, call, ServiceError } from "./http.js";
import { headers, type Ctx } from "./immich.js";

/**
 * Changing date, place and description of photos. Everything is written to Immich itself (which also puts it
 * into the photo's XMP sidecar), so the Immich apps show the same.
 */

const S = "immich";

/** Updates use PUT up to Immich 3 and PATCH from Immich 4; the wrong one answers 404. */
export async function update(ctx: Ctx, path: string, body: unknown) {
  const send = (method: "PUT" | "PATCH") =>
    call(S, ctx.target, path, { method, headers: { ...headers(ctx.creds), "content-type": "application/json" }, body: JSON.stringify(body), timeoutMs: 60_000 });
  try {
    return await send("PUT");
  } catch (err) {
    if (!(err instanceof ServiceError) || err.code !== "not_found") throw err;
    return send("PATCH");
  }
}

interface Raw {
  fileCreatedAt: string;
  localDateTime: string;
  exifInfo?: { timeZone?: string | null; city?: string | null; state?: string | null; country?: string | null } | null;
}

const read = (ctx: Ctx, id: string) => callJson<Raw>(S, ctx.target, `/api/assets/${encodeURIComponent(id)}`, { headers: headers(ctx.creds) });

const utcMs = (s: string) => Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);

/** Minutes a time zone is ahead of UTC at a wall-clock time ("UTC+2", "UTC-3:30" or "Europe/Berlin"). */
export function zoneOffset(zone: string, wallMs: number): number | null {
  const fixed = /^(?:UTC|GMT)(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$/.exec(zone);
  if (fixed) return (fixed[1] === "-" ? -1 : 1) * (Number(fixed[2] ?? 0) * 60 + Number(fixed[3] ?? 0));
  try {
    const f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    const at = (ms: number) => {
      const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
      return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60_000;
    };
    // The offset depends on the moment, the moment on the offset: the second pass settles clock changes.
    return at(wallMs - at(wallMs) * 60_000);
  } catch {
    return null;
  }
}

/** "2024-05-01T12:30" in a zone → "2024-05-01T12:30:00.000+02:00". */
export function withOffset(local: string, offsetMinutes: number) {
  const wall = new Date(utcMs(local)).toISOString().slice(0, 23);
  const abs = Math.abs(offsetMinutes);
  const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return `${wall}${offsetMinutes < 0 ? "-" : "+"}${two(abs / 60)}:${two(abs % 60)}`;
}

export interface DetailsPatch {
  /** New wall-clock time at the place of the photo, "YYYY-MM-DDTHH:mm". The photo keeps its time zone. */
  local?: string;
  description?: string;
  place?: { lat: number; lon: number };
}

/**
 * Changes one photo and waits (a few seconds at most) until Immich has worked it in: date in the timeline and
 * place name follow from a job that runs after the answer. `pending` = Immich is still busy with it.
 */
export async function updateDetails(ctx: Ctx, id: string, patch: DetailsPatch): Promise<{ pending: boolean }> {
  const before = await read(ctx, id);
  const wall = patch.local ? utcMs(patch.local) : null;
  const body: Record<string, unknown> = {};
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.place) Object.assign(body, { latitude: patch.place.lat, longitude: patch.place.lon });
  if (wall !== null) {
    const zone = before.exifInfo?.timeZone;
    const offset = (zone ? zoneOffset(zone, wall) : null) ?? Math.round((utcMs(before.localDateTime) - utcMs(before.fileCreatedAt)) / 60_000);
    body.dateTimeOriginal = withOffset(patch.local!, offset);
  }
  await update(ctx, `/api/assets/${encodeURIComponent(id)}`, body);
  if (wall === null && !patch.place) return { pending: false };

  const placeOf = (r: Raw) => [r.exifInfo?.city, r.exifInfo?.state, r.exifInfo?.country].join("|");
  for (let i = 0; i < 9; i++) {
    await new Promise((r) => setTimeout(r, 700));
    const now = await read(ctx, id).catch(() => null);
    if (!now) continue;
    const dateDone = wall === null || Math.abs(utcMs(now.localDateTime) - wall) < 60_000;
    const placeDone = !patch.place || placeOf(now) !== placeOf(before);
    if (dateDone && placeDone) return { pending: false };
  }
  return { pending: true };
}

/** Several photos at once: the date is moved by a number of minutes, so the distances between them stay. */
export async function updateMany(ctx: Ctx, ids: string[], patch: { shiftMinutes?: number; description?: string; place?: { lat: number; lon: number } }) {
  const body: Record<string, unknown> = {};
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.place) Object.assign(body, { latitude: patch.place.lat, longitude: patch.place.lon });
  if (patch.shiftMinutes) body.dateTimeRelative = patch.shiftMinutes;
  if (!Object.keys(body).length) return;
  for (let i = 0; i < ids.length; i += 1000) await update(ctx, "/api/assets", { ids: ids.slice(i, i + 1000), ...body });
}

export interface Place {
  name: string;
  region: string;
  lat: number;
  lon: number;
}

/** Towns by name, from Immich's own place list (nothing is asked outside). */
export async function searchPlaces(ctx: Ctx, name: string): Promise<Place[]> {
  const res = await callJson<{ name: string; admin1name?: string | null; admin2name?: string | null; latitude: number; longitude: number }[]>(
    S,
    ctx.target,
    `/api/search/places?name=${encodeURIComponent(name)}`,
    { headers: headers(ctx.creds) },
  );
  return res.slice(0, 20).map((p) => ({ name: p.name, region: [p.admin2name, p.admin1name].filter(Boolean).join(", "), lat: p.latitude, lon: p.longitude }));
}
