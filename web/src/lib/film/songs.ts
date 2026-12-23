import americana from "@/assets/music/americana.mp3";
import angelShare from "@/assets/music/angel-share.mp3";
import carefree from "@/assets/music/carefree.mp3";
import clearAir from "@/assets/music/clear-air.mp3";
import dreamCulture from "@/assets/music/dream-culture.mp3";
import fretless from "@/assets/music/fretless.mp3";
import inspired from "@/assets/music/inspired.mp3";
import lifeOfRiley from "@/assets/music/life-of-riley.mp3";
import windswept from "@/assets/music/windswept.mp3";
import { downloadUrl } from "@/lib/files";

/**
 * The music for films. The songs that come along are by Kevin MacLeod (incompetech.com), licensed under
 * CC BY 4.0: everyone may pass them on and use them in films as long as the credit is shown, which is why every
 * film ends with it (`credit`). They are shortened and set to the same loudness. See assets/music/README.md.
 */

export type Mood = "calm" | "happy" | "epic";
export const MOODS: Mood[] = ["calm", "happy", "epic"];

export interface Song {
  /** Name of a song that comes along, or "nc:" + path of a file in the user's Nextcloud. */
  id: string;
  title: string;
  url: string;
  /** Must be shown at the end of the film. */
  credit?: string;
  /** Rises towards a climax: the film takes the part where that falls near its end. */
  rises?: boolean;
}

const ours = (mood: Mood, id: string, title: string, url: string, rises = false) => ({ mood, id, title, url, rises, credit: `${title} – Kevin MacLeod (incompetech.com), CC BY 4.0` });

export const SONGS: (Song & { mood: Mood })[] = [
  ours("calm", "windswept", "Windswept", windswept),
  ours("calm", "clear-air", "Clear Air", clearAir),
  ours("calm", "dream-culture", "Dream Culture", dreamCulture),
  ours("happy", "carefree", "Carefree", carefree),
  ours("happy", "life-of-riley", "Life of Riley", lifeOfRiley),
  ours("happy", "fretless", "Fretless", fretless),
  ours("epic", "americana", "Americana", americana, true),
  ours("epic", "inspired", "Inspired", inspired),
  ours("epic", "angel-share", "Angel Share", angelShare, true),
];

const OWN = "nc:";
export const isOwnSong = (id: string) => id.startsWith(OWN);

/** A song from the user's Nextcloud. */
export function ownSong(path: string): Song {
  const name = path.split("/").pop() ?? path;
  return { id: OWN + path, title: name.replace(/\.[^.]+$/, ""), url: downloadUrl(path, true) };
}

/** Another song for every review, but always the same one for this review. */
export function defaultSong(mood: Mood, key: string): Song {
  const list = SONGS.filter((s) => s.mood === mood);
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

export const songById = (id: string): Song | undefined => (isOwnSong(id) ? ownSong(id.slice(OWN.length)) : SONGS.find((s) => s.id === id));
