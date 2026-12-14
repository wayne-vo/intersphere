import { useSyncExternalStore } from "react";

/**
 * How photo grids look on this device: tiles per row (separately for phone and wide screens),
 * square or original aspect ratio, and the timeline view (years / months / days / all).
 * Kept in localStorage – it is a per-device taste, like the zoom level in a photo app.
 */
export type TimelineView = "years" | "months" | "days" | "all";
export interface PhotoGridPrefs {
  colsWide: number;
  colsPhone: number;
  square: boolean;
  view: TimelineView;
}

const KEY = "nexdesk.photos.grid";
export const COLS_WIDE = { min: 3, max: 16, initial: 8 };
export const COLS_PHONE = { min: 1, max: 8, initial: 3 };
const defaults: PhotoGridPrefs = { colsWide: COLS_WIDE.initial, colsPhone: COLS_PHONE.initial, square: true, view: "days" };

let state: PhotoGridPrefs = load();
const listeners = new Set<() => void>();

function load(): PhotoGridPrefs {
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<PhotoGridPrefs>) };
  } catch {
    return defaults;
  }
}

export function setPhotoGrid(patch: Partial<PhotoGridPrefs>) {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function usePhotoGrid() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
    () => state,
  );
}

const clamp = (n: number, r: { min: number; max: number }) => Math.max(r.min, Math.min(r.max, Math.round(n)));

/** Tiles per row for the current layout, and a setter that respects the limits. */
export function useGridCols(wide: boolean) {
  const p = usePhotoGrid();
  const range = wide ? COLS_WIDE : COLS_PHONE;
  const cols = clamp(wide ? p.colsWide : p.colsPhone, range);
  const setCols = (n: number) => setPhotoGrid(wide ? { colsWide: clamp(n, range) } : { colsPhone: clamp(n, range) });
  return { cols, setCols, range };
}
