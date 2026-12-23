import { thumb, videoUrl } from "@/lib/photos";
import { clipAt, makeBackdrop, type Picture } from "./draw";
import type { Clip, Film, Shot } from "./plan";

/** The pictures of a film: only those around the current moment are kept in memory. */

async function load(url: string): Promise<ImageBitmap> {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(String(res.status));
  return createImageBitmap(await res.blob());
}

/** Photos for saving are taken larger than on screen, but never larger than the video needs. */
const MAX_EDGE = 2900;

export async function loadPicture(id: string, large: boolean): Promise<Picture> {
  let image: ImageBitmap | HTMLCanvasElement;
  try {
    image = await load(thumb(id, large ? "fullsize" : "preview"));
  } catch (err) {
    if (!large) throw err;
    image = await load(thumb(id, "preview"));
  }
  const k = MAX_EDGE / Math.max(image.width, image.height);
  if (k < 1) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * k);
    canvas.height = Math.round(image.height * k);
    const c = canvas.getContext("2d")!;
    c.imageSmoothingQuality = "high";
    c.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    image = canvas;
  }
  return { source: image, width: image.width, height: image.height, backdrop: makeBackdrop(image, image.width, image.height) };
}

export function release(p: Picture | null | undefined) {
  if (!p) return;
  if (p.source instanceof ImageBitmap) p.source.close();
  // Safari frees the memory of a canvas only when it is emptied.
  else if (p.source instanceof HTMLCanvasElement) p.source.width = 0;
}

interface Entry {
  picture: Picture | null;
  done: boolean;
  gone: boolean;
  video?: HTMLVideoElement;
  /** The video can be drawn. */
  moving: boolean;
}

const AHEAD = 3;

/** Pictures and videos for playing: loads ahead, drops what is over, keeps videos in step with the film. */
export class LiveMedia {
  private entries = new Map<Shot, Entry>();
  constructor(private film: Film) {}

  /** Another film (e.g. a different mood): pictures that are in both stay. */
  setFilm(film: Film) {
    if (film === this.film) return;
    const old = new Map([...this.entries].map(([s, e]) => [s.asset.id + (s.video ?? ""), e] as const));
    this.entries.clear();
    for (const shot of film.clips.flatMap((c) => c.shots)) {
      const key = shot.asset.id + (shot.video ?? "");
      const e = old.get(key);
      if (!e) continue;
      old.delete(key);
      this.entries.set(shot, e);
    }
    for (const e of old.values()) this.drop(e);
    this.film = film;
  }

  private around(t: number): Clip[] {
    const i = clipAt(this.film, t);
    return this.film.clips.slice(Math.max(0, i - 1), i + 1 + AHEAD);
  }

  /** Call for every frame. Returns whether everything for this moment is there. */
  update(t: number, playing: boolean): boolean {
    const near = this.around(t);
    const wanted = new Set(near.flatMap((c) => c.shots));
    for (const [shot, e] of this.entries)
      if (!wanted.has(shot)) {
        this.drop(e);
        this.entries.delete(shot);
      }
    let ready = true;
    for (const clip of near) {
      const on = t >= clip.start - clip.over / 2 && t <= clip.end + 0.8;
      for (const shot of clip.shots) {
        const e = this.entries.get(shot) ?? this.start(shot);
        if (on && !e.done) ready = false;
        if (e.video) this.sync(e, shot, t - (clip.start - clip.over / 2), on && playing, on);
      }
    }
    return ready;
  }

  private start(shot: Shot): Entry {
    const e: Entry = { picture: null, done: false, gone: false, moving: false };
    this.entries.set(shot, e);
    void loadPicture(shot.asset.id, false)
      .then((p) => (e.gone ? release(p) : (e.picture = p)))
      .catch(() => undefined)
      .finally(() => (e.done = true));
    if (shot.video) {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      v.src = videoUrl(shot.video);
      v.addEventListener("loadeddata", () => {
        if (shot.from) v.currentTime = shot.from;
        e.moving = true;
      });
      // Not playable here: the picture stays.
      v.addEventListener("error", () => (e.moving = false));
      e.video = v;
    }
    return e;
  }

  private sync(e: Entry, shot: Shot, at: number, play: boolean, on: boolean) {
    const v = e.video!;
    if (!e.moving) return;
    if (!on) {
      if (!v.paused) v.pause();
      return;
    }
    const want = Math.min(shot.from + Math.max(0, at), (v.duration || 1e9) - 0.05);
    if (Math.abs(v.currentTime - want) > (play ? 0.35 : 0.05) && !v.seeking) v.currentTime = want;
    if (play && v.paused && !v.ended) void v.play().catch(() => (e.moving = false));
    else if (!play && !v.paused) v.pause();
  }

  picture = (shot: Shot): Picture | null => {
    const e = this.entries.get(shot);
    if (!e) return null;
    const v = e.video;
    if (v && e.moving && v.readyState >= 2 && v.videoWidth) return { source: v, width: v.videoWidth, height: v.videoHeight, backdrop: e.picture?.backdrop };
    return e.picture;
  };

  private drop(e: Entry) {
    e.gone = true;
    release(e.picture);
    if (e.video) {
      e.video.pause();
      e.video.removeAttribute("src");
      e.video.load();
    }
  }

  close() {
    for (const e of this.entries.values()) this.drop(e);
    this.entries.clear();
  }
}
