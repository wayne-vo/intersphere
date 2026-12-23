import { useCallback, useMemo } from "react";
import { usePref } from "@/lib/prefs";
import type { Length } from "./plan";
import { defaultSong, songById, type Mood } from "./songs";

/** What the user changed about the film of one review; the rest is chosen for them. Kept on the server like all preferences. */
export interface FilmSettings {
  mood: Mood;
  length: Length;
  /** Missing = one that fits the mood. */
  song?: string;
  title?: string;
  /** Beginnings of the ids of photos that must not be in the film. */
  without: string[];
}

type Stored = Partial<FilmSettings>;
const PREF = "photos.films";
/** All preferences together have limited space: only the films changed last are remembered. */
const MAX_FILMS = 25;
const MAX_WITHOUT = 60;
const short = (id: string) => id.slice(0, 8);
const NONE = {};

export function useFilmSettings(key: string) {
  const [films, setFilms, ready] = usePref<Record<string, Stored>>(PREF, NONE);
  const stored = films[key];
  const settings = useMemo((): FilmSettings => ({ mood: "calm", length: "medium", without: [], ...stored }), [stored]);
  const change = useCallback(
    (patch: Stored) => {
      const { [key]: old, ...others } = films;
      const next = Object.fromEntries(Object.entries({ ...old, ...patch }).filter(([, v]) => v !== undefined && v !== ""));
      setFilms(Object.fromEntries([...Object.entries(others).slice(1 - MAX_FILMS), [key, next]]));
    },
    [films, key, setFilms],
  );
  // A song that no longer comes along: fall back to the usual one.
  const song = useMemo(() => (settings.song && songById(settings.song)) || defaultSong(settings.mood, key), [settings.song, settings.mood, key]);
  return {
    settings,
    song,
    ready,
    change,
    isOut: useCallback((id: string) => settings.without.includes(short(id)), [settings.without]),
    leaveOut: (id: string) => change({ without: [...settings.without, short(id)].slice(-MAX_WITHOUT) }),
  };
}
