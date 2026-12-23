import { useQuery } from "@tanstack/react-query";
import { ApiError, api } from "./api";
import { rangeText } from "./intl";
import type { Asset } from "./photos";

/** Reviews of trips and people, found by the server (services/photoReviews.ts). */

interface Share {
  name: string;
  share: number;
}
export interface TripReview {
  /** First day, "YYYY-MM-DD". */
  id: string;
  /** Local time written as UTC, like `Asset.createdAt`. */
  start: string;
  end: string;
  cities: Share[];
  countries: Share[];
  abroad: boolean;
  count: number;
  cover: string | null;
  thumbhash: string | null;
  people: { id: string; name: string }[];
}
export interface PersonReview {
  id: string;
  name: string;
  count: number;
  from: number;
  to: number;
  cover: string | null;
  thumbhash: string | null;
}
interface Reviews {
  trips: TripReview[];
  people: PersonReview[];
  /** Still being worked out for the first time. */
  pending?: boolean;
}

export function useReviews(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["photos", "reviews"],
    queryFn: () => api<Reviews>("/photos/reviews"),
    staleTime: 10 * 60_000,
    retry: false,
    refetchInterval: (q) => (q.state.data?.pending ? 3000 : false),
  });
}

export type ReviewKind = "trips" | "people";

export function useReviewPhotos(kind: ReviewKind, id: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["photos", "review", kind, id],
    queryFn: () => api<{ highlights: string[]; film: string[]; assets: Asset[]; trip?: TripReview; pending?: boolean }>(`/photos/reviews/${kind}/${id}`),
    staleTime: 5 * 60_000,
    retry: (n, err) => n < 2 && !(err instanceof ApiError && err.code === "not_found"),
    refetchInterval: (q) => (q.state.data?.pending ? 3000 : false),
  });
}

// ---- Names -----------------------------------------------------------------------------

/** Immich names countries in English; these differ from the browser's English names. */
const ALIASES: Record<string, string> = {
  "united states of america": "US",
  "russian federation": "RU",
  "czech republic": "CZ",
  turkey: "TR",
  türkiye: "TR",
  vatican: "VA",
  "holy see (vatican city state)": "VA",
  "ivory coast": "CI",
  "cote d'ivoire": "CI",
  "cape verde": "CV",
  macedonia: "MK",
  "the netherlands": "NL",
  "people's republic of china": "CN",
  "republic of korea": "KR",
  "hong kong": "HK",
  macao: "MO",
  palestine: "PS",
  myanmar: "MM",
};
let codes: Map<string, string> | null = null;
const plain = (name: string) => name.toLowerCase().replace(/&/g, "and").replace(/’/g, "'").replace(/\bst\.? /g, "saint ").trim();

function countryName(name: string, locale: string): string {
  if (!codes) {
    codes = new Map();
    const english = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
    for (let a = 65; a <= 90; a++)
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const n = english.of(code);
        // Outdated codes (e.g. "DD") share a name with a current one that comes first or is an alias.
        if (n && !codes.has(plain(n))) codes.set(plain(n), code);
      }
    for (const [n, code] of Object.entries(ALIASES)) codes.set(n, code);
  }
  const code = codes.get(plain(name));
  return (code && new Intl.DisplayNames(locale, { type: "region", fallback: "none" }).of(code)) || name;
}

export const listText = (names: string[], locale: string) => new Intl.ListFormat(locale, { type: "conjunction" }).format(names);

/** One place that stands for the whole trip, and one that is worth a mention. */
const MAIN = 0.6;
const PART = 0.2;

/** "London", "Italien und Schweiz", "Binz und Sassnitz". Empty if Immich knows no names. */
export function tripTitle(trip: TripReview, locale: string): string {
  const [city] = trip.cities;
  if (city && city.share >= MAIN) return city.name;
  const countries = trip.countries.filter((c) => c.share >= PART).slice(0, 2);
  if (trip.abroad && countries.length)
    return listText(
      countries.map((c) => countryName(c.name, locale)),
      locale,
    );
  if (city)
    return listText(
      trip.cities
        .filter((c, i) => !i || c.share >= PART)
        .slice(0, 2)
        .map((c) => c.name),
      locale,
    );
  return trip.countries[0] ? countryName(trip.countries[0].name, locale) : "";
}

/** The towns of a trip that is named after a country. */
export function tripTowns(trip: TripReview, locale: string): string {
  const title = tripTitle(trip, locale);
  const towns = trip.cities.slice(0, 3).map((c) => c.name);
  return towns.some((c) => title.includes(c)) ? "" : towns.join(", ");
}

/** "3.–12. Mai 2024" */
export const tripDates = (trip: TripReview, locale: string) => rangeText(new Date(trip.start), new Date(trip.end), locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/**
 * A few reviews for the start page, different ones every day: trips that were around this time of the year
 * come first, the rest follows in turn, and up to two people are always among them.
 */
export function reviewsOfTheDay(r: Reviews, today = new Date()): { trips: TripReview[]; people: PersonReview[] } {
  const day = Math.floor((today.getTime() - today.getTimezoneOffset() * 60_000) / 86_400_000);
  const dayOfYear = (d: Date) => (Date.UTC(2000, d.getUTCMonth(), d.getUTCDate()) - Date.UTC(2000, 0, 1)) / 86_400_000;
  const now = dayOfYear(new Date(day * 86_400_000));
  const past = r.trips.filter((trip) => day * 86_400_000 - Date.parse(trip.end) > 30 * 86_400_000);
  const near = past.filter((trip) => {
    const d = Math.abs(dayOfYear(new Date(trip.start)) - now);
    return Math.min(d, 366 - d) <= 7;
  });
  const others = past.filter((trip) => !near.includes(trip));
  const from = others.length ? (day * 3) % others.length : 0;
  return {
    trips: [...near, ...others.slice(from), ...others.slice(0, from)].slice(0, 6),
    people: [...r.people.slice(day % (r.people.length || 1)), ...r.people.slice(0, day % (r.people.length || 1))].slice(0, 2),
  };
}
