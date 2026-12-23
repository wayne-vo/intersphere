import { findBeats, type Beats } from "./beats";
import type { Film } from "./plan";
import type { Song } from "./songs";

/** Music of a film: loading a song with its beats, playing it, and mixing it down for the saved video. */

export interface LoadedSong {
  buffer: AudioBuffer;
  beats: Beats;
}

let ctx: AudioContext | null = null;

/** Browsers allow sound only from a tap on: call this right in the click that opens a film. */
export function unlockSound() {
  ctx ??= new AudioContext();
  void ctx.resume().catch(() => undefined);
  // iPhone: otherwise the silent switch mutes the music, unlike in every video app.
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "playback";
}

/** After a film: lets other apps play again and saves power. */
export function releaseSound() {
  void ctx?.suspend().catch(() => undefined);
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "auto";
}

/** Larger files would need several hundred MB once unpacked. */
export const MAX_SONG_BYTES = 40 * 1024 * 1024;

// The last few only: a song takes about 50 MB unpacked.
const songs = new Map<string, Promise<LoadedSong>>();

export function loadSong(song: Song): Promise<LoadedSong> {
  let p = songs.get(song.id);
  if (!p) {
    p = (async () => {
      const res = await fetch(song.url, { credentials: "same-origin" });
      if (!res.ok) throw new Error("song");
      if (Number(res.headers.get("content-length") ?? 0) > MAX_SONG_BYTES) throw new Error("song");
      ctx ??= new AudioContext();
      const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
      return { buffer, beats: await findBeats(buffer) };
    })();
    p.catch(() => songs.delete(song.id));
  }
  songs.delete(song.id);
  songs.set(song.id, p);
  for (const id of [...songs.keys()].slice(0, -2)) songs.delete(id);
  return p;
}

/** The music goes down slowly while the credit is shown. */
function fade(gain: AudioParam, film: Film, at: number, now: number) {
  const from = film.outro - 0.5;
  const level = (t: number) => (t <= from ? 1 : Math.max(0, 1 - (t - from) / (film.duration - 0.1 - from)));
  gain.setValueAtTime(at < 0.05 ? 0 : level(at), now);
  if (at < 0.05) gain.linearRampToValueAtTime(1, now + 0.08);
  if (at < from) gain.setValueAtTime(1, now + from - at);
  gain.linearRampToValueAtTime(0, now + Math.max(0.01, film.duration - 0.1 - at));
}

/** Plays the song and is the clock of the film: pictures follow what is heard. */
export class Player {
  private node: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private startedAt = 0;
  private at = 0;

  get playing() {
    return !!this.node;
  }

  /** False if the browser wants a tap first. */
  async play(film: Film, song: AudioBuffer, at: number): Promise<boolean> {
    this.pause();
    const c = (ctx ??= new AudioContext());
    if (c.state !== "running") {
      // Without a tap this never settles in some browsers.
      await Promise.race([c.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 400))]);
      if ((c.state as string) !== "running") return false;
    }
    if (this.node) return true;
    const node = c.createBufferSource();
    const gain = c.createGain();
    node.buffer = song;
    node.connect(gain).connect(c.destination);
    const now = c.currentTime + 0.03;
    fade(gain.gain, film, at, now);
    node.start(now, film.offset + at);
    this.node = node;
    this.gain = gain;
    this.startedAt = now;
    this.at = at;
    return true;
  }

  /** Second of the film that is heard now (Bluetooth headphones are a good bit behind). */
  time(): number {
    if (!this.node || !ctx) return this.at;
    const late = ctx.outputLatency || ctx.baseLatency || 0;
    return Math.max(this.at, this.at + ctx.currentTime - this.startedAt - late);
  }

  pause() {
    if (!this.node) return;
    this.at = this.time();
    this.node.stop();
    this.node.disconnect();
    this.gain?.disconnect();
    this.node = this.gain = null;
  }
}

/** The sound of the whole film, for the saved video. */
export async function mixDown(film: Film, song: AudioBuffer): Promise<AudioBuffer> {
  const rate = 48000;
  const c = new OfflineAudioContext(2, Math.ceil(film.duration * rate), rate);
  const node = c.createBufferSource();
  const gain = c.createGain();
  node.buffer = song;
  node.connect(gain).connect(c.destination);
  fade(gain.gain, film, 0, 0);
  node.start(0, film.offset);
  return c.startRendering();
}
