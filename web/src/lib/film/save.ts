import { videoUrl } from "@/lib/photos";
import { clipAt, clipsAt, drawFilm, type FilmTexts, type Picture } from "./draw";
import { loadPicture, release } from "./media";
import type { Film, Shot } from "./plan";
import { mixDown } from "./sound";

/**
 * Saves a film as an MP4 (H.264 + AAC, what messengers and TVs understand). Every frame is drawn and encoded on this
 * device with WebCodecs, nothing is sent anywhere. Loaded only when somebody saves a film.
 */

const FPS = 30;
const BITRATE = 9_000_000;

export class NotSupported extends Error {}

type Video = { at: (t: number) => Promise<Picture | null>; close: () => void };

export async function saveFilm(film: Film, song: AudioBuffer, texts: FilmTexts, onProgress: (p: number) => void, signal: AbortSignal): Promise<Blob> {
  const mb = await import("mediabunny");
  const [width, height] = film.wide ? [1920, 1080] : [1080, 1920];
  if (typeof VideoEncoder === "undefined" || !(await mb.canEncodeVideo("avc", { width, height, bitrate: BITRATE }))) throw new NotSupported();
  if (!(await mb.canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48000, bitrate: 192_000 }))) (await import("@mediabunny/aac-encoder")).registerAacEncoder();

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d", { alpha: false })!;
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const frames = new mb.CanvasSource(canvas, { codec: "avc", bitrate: BITRATE, keyFrameInterval: 2 });
  const sound = new mb.AudioBufferSource({ codec: "aac", bitrate: 192_000 });
  output.addVideoTrack(frames, { frameRate: FPS });
  output.addAudioTrack(sound);

  /** Frames of a video in order, or null if this browser cannot decode it (then its picture stays). */
  const openVideo = async (shot: Shot): Promise<Video | null> => {
    const input = new mb.Input({ source: new mb.UrlSource(new URL(videoUrl(shot.video!), location.href)), formats: mb.ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) throw new Error("codec");
      const list = new mb.CanvasSink(track, { poolSize: 4 }).canvases(shot.from);
      let current = (await list.next()).value ?? null;
      let next = (await list.next()).value ?? null;
      return {
        at: async (t) => {
          while (next && next.timestamp <= shot.from + t) {
            current = next;
            next = (await list.next()).value ?? null;
          }
          return current && { source: current.canvas, width: current.canvas.width, height: current.canvas.height };
        },
        close: () => {
          void list.return().catch(() => undefined);
          input.dispose();
        },
      };
    } catch {
      input.dispose();
      return null;
    }
  };

  const pictures = new Map<Shot, Promise<Picture | null>>();
  const videos = new Map<Shot, Promise<Video | null>>();
  const get = (shot: Shot) => {
    if (!pictures.has(shot)) pictures.set(shot, loadPicture(shot.asset.id, true).catch(() => null));
    if (shot.video && !videos.has(shot)) videos.set(shot, openVideo(shot));
  };
  const drop = (keep: Set<Shot>) => {
    for (const [s, p] of pictures) if (!keep.has(s)) (pictures.delete(s), void p.then(release));
    for (const [s, v] of videos) if (!keep.has(s)) (videos.delete(s), void v.then((x) => x?.close()));
  };

  try {
    await output.start();
    await sound.add(await mixDown(film, song));
    sound.close();
    const total = Math.round(film.duration * FPS);
    for (let f = 0; f < total; f++) {
      signal.throwIfAborted();
      const t = f / FPS;
      const now = clipsAt(film, t);
      const ahead = film.clips[clipAt(film, t) + 1];
      const shots = now.flatMap((x) => x.shots);
      drop(new Set([...shots, ...(ahead?.shots ?? [])]));
      const drawn = new Map<Shot, Picture | null>();
      for (const clip of now)
        for (const shot of clip.shots) {
          get(shot);
          const still = await pictures.get(shot)!;
          const moving = await (await videos.get(shot))?.at(Math.max(0, t - (clip.start - clip.over / 2)));
          drawn.set(shot, moving ? { ...moving, backdrop: still?.backdrop } : still);
        }
      ahead?.shots.forEach(get);
      drawFilm(c, film, t, texts, (s) => drawn.get(s) ?? null);
      await frames.add(t, 1 / FPS);
      if (f % 5 === 0) {
        onProgress(f / total);
        // A breath for the page, or its progress bar and "Cancel" would freeze.
        await new Promise((r) => setTimeout(r));
      }
    }
    frames.close();
    await output.finalize();
    onProgress(1);
    return new Blob([target.buffer!], { type: "video/mp4" });
  } catch (err) {
    await output.cancel().catch(() => undefined);
    throw err;
  } finally {
    drop(new Set());
    canvas.width = 0;
  }
}
