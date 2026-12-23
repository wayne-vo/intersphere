import type { Asset } from "./immich.js";

/**
 * Finds trips in a photo library: several days in a row far from home. Home is not asked for but worked out
 * as the place with photos in the most weeks – a holiday has many photos, but only in a few weeks.
 */

export interface Trip {
  /** Day it starts ("2024-05-03"), unique because trips never overlap. */
  id: string;
  /** Local time of the first and last photo away from home. */
  start: string;
  end: string;
  /** Places with their share of the trip's located photos, the most frequent first. */
  cities: Share[];
  countries: Share[];
  /** Not in the country home is in. */
  abroad: boolean;
}
export interface Share {
  name: string;
  share: number;
}
export type Located = Asset & { geo: NonNullable<Asset["geo"]> };

const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** Away means farther from home than this. */
const AWAY_KM = 60;
/** Photos this close together count as one place. */
const CELL_KM = 25;
/** People move: home is looked for in the year before and after. */
const HOME_WINDOW = 365 * DAY;
/** Fewer weeks than this say nothing about where someone lives. */
const HOME_WEEKS = 4;
/** A place with this share of home's weeks is a second home (work, partner), not a destination. */
const SECOND_HOME = 0.4;
/** Days without a located photo that a trip may contain. */
const MAX_GAP = 3 * DAY;
/** A single photo with home's coordinates in between (sent by someone, wrong position) does not end a trip. */
const HOME_GAP = 18 * 3600_000;
const MIN_LENGTH = 20 * 3600_000;
const MIN_PHOTOS = 10;

export const timeOf = (a: Asset) => Date.parse(a.createdAt.endsWith("Z") ? a.createdAt : `${a.createdAt}Z`);

function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(x)));
}

interface Spot {
  lat: number;
  lon: number;
  country: string | null;
  /** Weeks with photos there, ascending. */
  weeks: number[];
}

/** Groups the photos into places; the first photo of a place is its centre. */
function spots(photos: Located[]): Spot[] {
  const out: Spot[] = [];
  // Only places in the same or a neighbouring 1° row can be close enough.
  const rows = new Map<number, Spot[]>();
  for (const p of photos) {
    const row = Math.floor(p.geo.lat);
    const week = Math.floor(timeOf(p) / WEEK);
    let spot: Spot | undefined;
    for (const r of [row, row - 1, row + 1]) if ((spot = rows.get(r)?.find((s) => km(s, p.geo) < CELL_KM))) break;
    if (!spot) {
      spot = { lat: p.geo.lat, lon: p.geo.lon, country: p.geo.country, weeks: [] };
      out.push(spot);
      rows.set(row, [...(rows.get(row) ?? []), spot]);
    }
    if (spot.weeks[spot.weeks.length - 1] !== week) spot.weeks.push(week);
  }
  return out;
}

/** The places someone lives at around a time; empty if the photos do not tell. */
function homesAround(all: Spot[], from: number, to: number): Spot[] {
  const counted = all.map((s) => ({ s, n: s.weeks.filter((w) => w * WEEK >= from && w * WEEK <= to).length })).sort((a, b) => b.n - a.n);
  const most = counted[0]?.n ?? 0;
  return most < HOME_WEEKS ? [] : counted.filter((c) => c.n >= Math.max(HOME_WEEKS, most * SECOND_HOME)).map((c) => c.s);
}

function shares(names: (string | null)[]): Share[] {
  const counts = new Map<string, number>();
  let total = 0;
  for (const n of names) if (n) counts.set(n, (counts.get(n) ?? 0) + 1), total++;
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, n]) => ({ name, share: Math.round((n / total) * 100) / 100 }));
}

/** Trips, newest first. `photos`: the whole timeline in any order. */
export function findTrips(photos: Asset[]): Trip[] {
  const sorted = photos.filter((p) => Number.isFinite(timeOf(p))).sort((a, b) => timeOf(a) - timeOf(b));
  const located = sorted.filter((p): p is Located => !!p.geo);
  const all = spots(located);
  const ever = homesAround(all, -Infinity, Infinity);
  // Without any home nothing can be far from it.
  if (!ever.length) return [];

  const homes = new Map<number, Spot[]>();
  const homeAt = (ts: number) => {
    const month = Math.floor(ts / (30 * DAY));
    let h = homes.get(month);
    if (!h) {
      h = homesAround(all, ts - HOME_WINDOW, ts + HOME_WINDOW);
      homes.set(month, (h = h.length ? h : ever));
    }
    return h;
  };

  const groups: Located[][] = [];
  let homeSince = false;
  for (const p of located) {
    const ts = timeOf(p);
    if (homeAt(ts).some((h) => km(h, p.geo) < AWAY_KM)) {
      homeSince = true;
      continue;
    }
    const group = groups[groups.length - 1];
    const gap = group ? ts - timeOf(group[group.length - 1]) : Infinity;
    if (gap > (homeSince ? HOME_GAP : MAX_GAP)) groups.push([p]);
    else group.push(p);
    homeSince = false;
  }

  const trips: Trip[] = [];
  for (const g of groups) {
    const start = timeOf(g[0]);
    const end = timeOf(g[g.length - 1]);
    if (end - start < MIN_LENGTH || g.length < MIN_PHOTOS) continue;
    const countries = shares(g.map((p) => p.geo.country));
    const home = homeAt(start)[0].country;
    trips.push({
      id: new Date(start).toISOString().slice(0, 10),
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      cities: shares(g.map((p) => p.geo.city)),
      countries,
      abroad: !!countries[0] && countries[0].name !== home,
    });
  }
  return trips.reverse();
}

/** Everything taken during a trip, also without a position. `photos` sorted by time or not. */
export const during = (trip: { start: string; end: string }, photos: Asset[]) => {
  const from = Date.parse(trip.start);
  const to = Date.parse(trip.end);
  return photos.filter((p) => timeOf(p) >= from && timeOf(p) <= to);
};

/** Two highlights are at least this far apart, so a series counts once. */
const APART = 3 * 60_000;

/**
 * The best of many photos, in order of time: every `period` (day, year) gets a share, favourites come first,
 * and no two are from the same moment. Photos without a position are left out where most have one – on a trip
 * these are mostly screenshots and pictures from chats.
 */
export function highlights(photos: Asset[], count: number, period: (a: Asset) => string): Asset[] {
  const placed = photos.filter((p) => p.geo);
  const pool = (placed.length * 2 >= photos.length ? placed : photos).slice().sort((a, b) => timeOf(a) - timeOf(b));
  if (pool.length <= count) return pool;
  const periods = new Map<string, Asset[]>();
  for (const p of pool) {
    const key = period(p);
    const list = periods.get(key);
    if (list) list.push(p);
    else periods.set(key, [p]);
  }
  // More periods than places: take evenly spread ones.
  let list = [...periods.values()];
  if (list.length > count) list = Array.from({ length: count }, (_, i) => list[Math.floor((i * list.length) / count)]);
  const weight = list.reduce((n, l) => n + Math.sqrt(l.length), 0);
  const out: Asset[] = [];
  for (const l of list) {
    const want = Math.max(1, Math.round((count * Math.sqrt(l.length)) / weight));
    const picked: Asset[] = [];
    const free = (a: Asset) => picked.every((b) => Math.abs(timeOf(a) - timeOf(b)) >= APART);
    const slot = l.length / Math.min(want, l.length);
    for (let i = 0; i * slot < l.length - 0.001; i++) {
      const part = l.slice(Math.floor(i * slot), Math.floor((i + 1) * slot)).filter(free);
      const middle = part[Math.floor(part.length / 2)];
      const best = part.find((a) => a.favorite && a.type === "IMAGE") ?? part.find((a) => a.favorite) ?? (middle?.type === "VIDEO" ? (part.find((a) => a.type === "IMAGE") ?? middle) : middle);
      if (best) picked.push(best);
    }
    out.push(...picked);
  }
  return out.sort((a, b) => timeOf(a) - timeOf(b));
}

/** Average brightness (0–1) from the ThumbHash: its first six bits. */
const brightness = (a: Asset) => (a.thumbhash ? (Buffer.from(a.thumbhash, "base64")[0] & 63) / 63 : 0.5);

/** The picture on a review's card: a favourite, otherwise a landscape photo from the middle; no night shots if possible. */
export function coverOf(best: Asset[]): Asset | null {
  const pictures = best.filter((a) => a.type === "IMAGE");
  const bright = pictures.filter((a) => brightness(a) > 0.25);
  const images = bright.length ? bright : pictures;
  const fromMiddle = images.map((a, i) => ({ a, d: Math.abs(i - images.length / 2) })).sort((x, y) => x.d - y.d).map((x) => x.a);
  return fromMiddle.find((a) => a.favorite) ?? fromMiddle.find((a) => a.ratio > 1) ?? fromMiddle[0] ?? best[0] ?? null;
}
