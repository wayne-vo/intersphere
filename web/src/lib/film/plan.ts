import type { Asset } from "@/lib/photos";
import type { Beats } from "./beats";
import type { Mood } from "./songs";

/**
 * Turns photos and the beats of a song into a film: which pictures, for how long, how they move and how one
 * follows the other. Nothing here is random, so the same review always gives the same film, on screen and saved.
 */

export type Length = "short" | "medium" | "long";
export const LENGTHS: Length[] = ["short", "medium", "long"];
export const SECONDS: Record<Length, number> = { short: 30, medium: 60, long: 120 };

/** Left, top, right, bottom of the faces, as shares of the picture. */
export type Box = [number, number, number, number];

export interface Shot {
  asset: Asset;
  faces?: Box;
  /** Id of the video that plays: the asset itself, or the moving part of a Live Photo. */
  video?: string;
  /** Second of the video the shot starts with. */
  from: number;
}

export type Cut = "none" | "cut" | "fade" | "slide" | "zoom";

export interface Clip {
  /** One picture, or two that share the screen because their shape does not fit it. */
  shots: Shot[];
  /** Seconds in the film; the change from the clip before lies around `start`. */
  start: number;
  end: number;
  cut: Cut;
  /** Length of that change. */
  over: number;
  /** Size at the beginning and end, 1 = just fills the screen. */
  zoom: [number, number];
  /** Direction of the slow move, -1 to 1 in each axis. */
  pan: [number, number];
}

export interface Film {
  mood: Mood;
  wide: boolean;
  clips: Clip[];
  /** Second of the song the film starts with. */
  offset: number;
  /** The pictures are gone, the credit follows. */
  outro: number;
  duration: number;
}

interface Style {
  /** Seconds a picture stays, roughly: the beat decides. */
  stay: number;
  /** Share of the usual time for the pictures in turn. */
  rhythm: number[];
  cuts: Cut[];
  over: Partial<Record<Cut, number>>;
  zoom: number;
}

const STYLES: Record<Mood, Style> = {
  calm: { stay: 4.6, rhythm: [1], cuts: ["fade"], over: { fade: 1.3 }, zoom: 0.08 },
  happy: { stay: 2.5, rhythm: [1, 1, 0.5, 0.5, 1], cuts: ["cut", "slide", "cut", "cut", "zoom"], over: { slide: 0.45, zoom: 0.4 }, zoom: 0.06 },
  epic: { stay: 3.4, rhythm: [1, 1, 1, 0.5, 0.5], cuts: ["fade", "zoom", "fade", "cut", "cut"], over: { fade: 0.8, zoom: 0.6 }, zoom: 0.13 },
};

/** The title needs this long to be read. */
const TITLE = 4;
const MIN_STAY = 0.9;
export const OUTRO = 2.6;

/** How many beats fit a time: only numbers that music is made of. */
const COUNTS = [1, 2, 4, 8, 16];
const beatsFor = (seconds: number, period: number) => COUNTS.reduce((a, b) => (Math.abs(Math.log((b * period) / seconds)) < Math.abs(Math.log((a * period) / seconds)) ? b : a));

/** Which part of the song: from its beginning, or so that its climax falls into the second half of the film. */
function chooseOffset(beats: Beats, seconds: number, songLength: number, rises: boolean): number {
  const bars = beats.times.filter((_, i) => i % 4 === beats.downbeat % 4);
  // Songs begin with silence or an upbeat now and then: start shortly before the first bar.
  const first = Math.max(0, (bars[0] ?? 0) - 0.05);
  if (!rises) return first;
  const mean = (from: number, to: number) => {
    const part = beats.loud.slice(Math.floor(from), Math.max(Math.floor(from) + 1, Math.floor(to)));
    return part.reduce((a, b) => a + b, 0) / Math.max(1, part.length);
  };
  let best = first;
  let score = -Infinity;
  for (const bar of bars) {
    if (bar + seconds + OUTRO > songLength) break;
    const s = mean(bar + seconds * 0.5, bar + seconds) - mean(bar, bar + seconds * 0.25);
    if (s > score) [best, score] = [Math.max(0, bar - 0.05), s];
  }
  return best;
}

/** `n` photos spread evenly over all of them; within its part a favourite wins, videos bring some life. */
function pick(pool: Asset[], n: number): Asset[] {
  if (pool.length <= n) return pool;
  return Array.from({ length: n }, (_, i) => {
    const part = pool.slice(Math.floor((i * pool.length) / n), Math.floor(((i + 1) * pool.length) / n));
    return part.find((a) => a.favorite) ?? part.find((a) => a.type === "VIDEO") ?? part[Math.floor(part.length / 2)];
  });
}

/** Less than this of a picture would be visible if it filled the screen on its own. */
const FITS = 0.6;
export const visibleShare = (ratio: number, screen: number) => Math.min(ratio / screen, screen / ratio);

/** Upright photos on a wide screen go side by side, wide ones on an upright screen on top of each other. */
function group(list: Asset[], wide: boolean): Asset[][] {
  const screen = wide ? 16 / 9 : 9 / 16;
  const odd = (a: Asset) => a.type === "IMAGE" && a.ratio > 0 && visibleShare(a.ratio, screen) < FITS && (wide ? a.ratio < 1.05 : a.ratio > 0.95);
  const rest = [...list];
  const out: Asset[][] = [];
  while (rest.length) {
    const a = rest.shift()!;
    // The first picture carries the title and stays alone.
    if (out.length && odd(a)) {
      // The partner may come a little later, the order of the story hardly changes.
      const j = rest.slice(0, 3).findIndex(odd);
      if (j >= 0) {
        out.push([a, rest.splice(j, 1)[0]]);
        continue;
      }
    }
    out.push([a]);
  }
  return out;
}

export interface FilmInput {
  /** All photos to choose from, oldest first. */
  pool: Asset[];
  faces: Record<string, Box>;
  mood: Mood;
  length: Length;
  beats: Beats;
  songLength: number;
  rises: boolean;
  wide: boolean;
}

export function planFilm({ pool, faces, mood, length, beats, songLength, rises, wide }: FilmInput): Film {
  const style = STYLES[mood];
  const target = Math.min(SECONDS[length], songLength) - OUTRO;
  const offset = chooseOffset(beats, target, songLength, rises);
  const first = Math.max(
    0,
    beats.times.findIndex((t) => t > offset),
  );
  const beatAt = (i: number) => (beats.times[first + i] ?? beats.times[beats.times.length - 1] + (first + i - beats.times.length + 1) * beats.period) - offset;

  // The times first: beats per picture, until the film is full.
  const usual = beatsFor(style.stay, beats.period);
  const starts = [0];
  let beat = Math.max(4, Math.ceil(TITLE / beats.period / 4) * 4);
  for (let i = 0; beatAt(beat) < target - MIN_STAY; i++) {
    starts.push(beatAt(beat));
    const n = Math.max(1, Math.round(usual * style.rhythm[i % style.rhythm.length]));
    beat += n * beats.period >= MIN_STAY ? n : usual;
  }

  // Then the pictures: two on one screen use up more of them.
  let groups: Asset[][] = [];
  for (let n = starts.length; ; n++) {
    groups = group(pick(pool, n), wide);
    if (groups.length >= starts.length || n >= pool.length) break;
  }
  groups = groups.slice(0, starts.length);
  const end = groups.length < starts.length ? starts[groups.length] : beatAt(beat);

  let live = 0;
  const clips = groups.map((g, i): Clip => {
    const start = starts[i];
    const stop = starts[i + 1] !== undefined && i + 1 < groups.length ? starts[i + 1] : end;
    const kind = i ? style.cuts[(i - 1) % style.cuts.length] : "none";
    const stay = stop - start;
    const over = Math.min(style.over[kind] ?? 0, stay * 0.45, i ? (start - starts[i - 1]) * 0.45 : 0);
    const shots = g.map((asset): Shot => {
      const shot: Shot = { asset, faces: faces[asset.id], from: 0 };
      if (asset.type === "VIDEO") {
        shot.video = asset.id;
        // The very first moments of a video are often shaky.
        shot.from = Math.min(1, Math.max(0, ((asset.duration ?? 0) - stay - 1) / 2));
      } else if (asset.live && g.length === 1 && i && stay < 5 && live++ % 2 === 0) shot.video = asset.live;
      return shot;
    });
    const zoomIn = i % 2 === 0;
    const small = 1.01;
    const big = 1.01 + style.zoom * (g.length > 1 ? 0.6 : 1) * Math.min(1, stay / style.stay);
    return {
      shots,
      start,
      end: stop,
      cut: kind,
      over,
      zoom: shots[0].video ? [1, 1] : zoomIn ? [small, big] : [big, small],
      pan: [i % 3 === 0 ? 1 : i % 3 === 1 ? -1 : 0, i % 4 < 2 ? 1 : -1],
    };
  });
  return { mood, wide, clips, offset, outro: end, duration: end + OUTRO };
}
