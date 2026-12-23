import { db, now } from "../db.js";
import * as immich from "./immich.js";
import { ServiceError } from "./http.js";
import { listPeople } from "./photoPeople.js";
import { coverOf, during, findTrips, highlights, timeOf, type Trip } from "./photoTrips.js";

/**
 * Reviews ("Rückblicke") made from the photos: trips and people. Working them out reads every month of the
 * timeline, so the list is kept in the database and renewed in the background; the photos of a single
 * review are always read fresh.
 */

export interface TripReview extends Trip {
  count: number;
  cover: string | null;
  thumbhash: string | null;
  /** Named people on several of its photos, the most frequent first. */
  people: { id: string; name: string }[];
}
export interface PersonReview {
  id: string;
  name: string;
  count: number;
  /** Years of the first and last photo. */
  from: number;
  to: number;
  cover: string | null;
  thumbhash: string | null;
}
export interface Reviews {
  trips: TripReview[];
  people: PersonReview[];
}

const HIGHLIGHTS = 30;
/** A long film with quick cuts needs more photos than the page shows as highlights. */
const FILM = 70;
/** The people looked at (Immich lists those with the most photos first) and what makes a review worthwhile. */
const MAX_PEOPLE = 24;
const MIN_PERSON_PHOTOS = 20;
/** Someone belongs to a trip with this many photos. */
const MIN_ON_TRIP = 3;
const FRESH = 12 * 3600_000;

const dayOf = (a: immich.Asset) => a.createdAt.slice(0, 10);
const yearOf = (a: immich.Asset) => a.createdAt.slice(0, 4);

/** Runs `fn` over the list, a few at a time: Immich should stay usable meanwhile. */
async function inParallel<T, R>(list: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < list.length; i += n) out.push(...(await Promise.all(list.slice(i, i + n).map(fn))));
  return out;
}

const withPlaces = { ...immich.TIMELINE, withCoordinates: "true" };

async function compute(ctx: immich.Ctx): Promise<Reviews> {
  const months = await immich.buckets(ctx);
  const photos = (await inParallel(months, 4, (m) => immich.bucket(ctx, m.bucket, withPlaces))).flat();
  const byId = new Map(photos.map((p) => [p.id, p]));

  const known = (await listPeople(ctx)).filter((p) => p.name && !p.hidden).slice(0, MAX_PEOPLE);
  const people = (
    await inParallel(known, 3, async (p) => {
      const mine = (await immich.searchIds(ctx, { personIds: [p.id] })).flatMap((id) => byId.get(id) ?? []);
      return { id: p.id, name: p.name, photos: mine };
    })
  ).sort((a, b) => b.photos.length - a.photos.length);

  const trips = findTrips(photos).map((trip): TripReview => {
    const all = during(trip, photos);
    const ids = new Set(all.map((a) => a.id));
    const cover = coverOf(highlights(all, HIGHLIGHTS, dayOf));
    const present = people
      .map((p) => ({ id: p.id, name: p.name, n: p.photos.filter((a) => ids.has(a.id)).length }))
      .filter((p) => p.n >= MIN_ON_TRIP)
      .sort((a, b) => b.n - a.n)
      .slice(0, 4);
    return { ...trip, count: all.length, cover: cover?.id ?? null, thumbhash: cover?.thumbhash ?? null, people: present.map(({ id, name }) => ({ id, name })) };
  });

  return {
    trips,
    people: people
      .filter((p) => p.photos.length >= MIN_PERSON_PHOTOS)
      .map((p) => {
        const cover = coverOf(highlights(p.photos, HIGHLIGHTS, yearOf));
        const years = p.photos.map((a) => Number(yearOf(a)));
        return {
          id: p.id,
          name: p.name,
          count: p.photos.length,
          from: years.reduce((a, b) => Math.min(a, b)),
          to: years.reduce((a, b) => Math.max(a, b)),
          cover: cover?.id ?? null,
          thumbhash: cover?.thumbhash ?? null,
        };
      }),
  };
}

const running = new Map<string, Promise<void>>();
/** Last failure per user: not tried again at once, and reported while there is nothing to show. */
const failed = new Map<string, { at: number; err: unknown }>();
const RETRY = 60_000;

/** The reviews as last worked out, or null while that happens for the first time. `source`: which Immich account. */
export function reviews(userId: string, source: string, ctx: immich.Ctx): Reviews | null {
  const row = db.prepare("SELECT data, created_at FROM photo_reviews WHERE user_id = ? AND source = ?").get(userId, source) as { data: string; created_at: number } | undefined;
  const key = `${userId}|${source}`;
  const failure = failed.get(key);
  const paused = !!failure && now() - failure.at < RETRY;
  if ((!row || now() - row.created_at > FRESH) && !running.has(key) && !paused) {
    running.set(
      key,
      compute(ctx)
        .then((data) => {
          db.prepare("INSERT OR REPLACE INTO photo_reviews (user_id, source, data, created_at) VALUES (?, ?, ?, ?)").run(userId, source, JSON.stringify(data), now());
          failed.delete(key);
        })
        .catch((err: unknown) => {
          console.warn(`photo reviews for ${userId} failed: ${(err as Error).message}`);
          failed.set(key, { at: now(), err });
        })
        .finally(() => running.delete(key)),
    );
  }
  if (row) return JSON.parse(row.data) as Reviews;
  if (paused) throw failure.err;
  return null;
}

/** Names as they are now: someone hidden, merged or renamed since must not show up as before. */
export async function withCurrentPeople(ctx: immich.Ctx, r: Reviews): Promise<Reviews> {
  const names = new Map((await listPeople(ctx)).filter((p) => p.name && !p.hidden).map((p) => [p.id, p.name]));
  const current = <P extends { id: string; name: string }>(list: P[]) => list.filter((p) => names.has(p.id)).map((p) => ({ ...p, name: names.get(p.id)! }));
  return { trips: r.trips.map((t) => ({ ...t, people: current(t.people) })), people: current(r.people) };
}

export interface ReviewPhotos {
  /** Ids of the best photos, in order of time. */
  highlights: string[];
  /** Ids of the photos a film is made from, in order of time. */
  film: string[];
  assets: immich.Asset[];
}

const newestFirst = (list: immich.Asset[]) => list.sort((a, b) => timeOf(b) - timeOf(a));

export async function tripPhotos(ctx: immich.Ctx, trip: TripReview): Promise<ReviewPhotos> {
  // Months in Immich follow local time, like the start and end of the trip.
  const from = trip.start.slice(0, 7);
  const to = trip.end.slice(0, 7);
  const months = (await immich.buckets(ctx)).filter((m) => m.bucket.slice(0, 7) >= from && m.bucket.slice(0, 7) <= to);
  const all = during(trip, (await inParallel(months, 4, (m) => immich.bucket(ctx, m.bucket, withPlaces))).flat());
  if (!all.length) throw new ServiceError("not_found", "immich");
  const best = (n: number) => highlights(all, n, dayOf).map((a) => a.id);
  return { highlights: best(HIGHLIGHTS), film: best(FILM), assets: newestFirst(all).map(({ geo: _, ...a }) => a) };
}

export async function personPhotos(ctx: immich.Ctx, personId: string): Promise<ReviewPhotos> {
  const all: immich.Asset[] = [];
  for (let page: number | null = 1; page && all.length < 20_000; ) {
    const res = immich.paged(await immich.searchMetadata(ctx, { personIds: [personId] }, page, 1000));
    all.push(...res.items);
    page = res.nextPage;
  }
  const best = (n: number) => highlights(all, n, yearOf).map((a) => a.id);
  return { highlights: best(HIGHLIGHTS), film: best(FILM), assets: newestFirst(all) };
}
