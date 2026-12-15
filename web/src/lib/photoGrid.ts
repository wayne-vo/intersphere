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

const KEY = "intersphere.photos.grid";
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

/**
 * Content width the wide column count refers to (the old max-w-7xl page minus padding).
 * Photos use the full width of big screens; to keep tiles the same size there, the saved
 * column count is scaled by how much wider the content area is than this.
 */
const BASE_WIDTH = 1216;
const MAX_WIDTH = 1920;

let vw = typeof window === "undefined" ? 1280 : window.innerWidth;
const vwListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("resize", () => {
    if (window.innerWidth === vw) return;
    vw = window.innerWidth;
    vwListeners.forEach((l) => l());
  });
}
function useViewportWidth() {
  return useSyncExternalStore(
    (l) => (vwListeners.add(l), () => vwListeners.delete(l)),
    () => vw,
    () => vw,
  );
}

/** Width taken by the photo info panel (components/photos/Inspector.tsx), 0 when hidden. */
let panel = 0;
export function setPhotoPanel(px: number) {
  if (px === panel) return;
  panel = px;
  // Same listeners as a resize: column counts are recomputed.
  vwListeners.forEach((l) => l());
}
function usePanelWidth() {
  return useSyncExternalStore(
    (l) => (vwListeners.add(l), () => vwListeners.delete(l)),
    () => panel,
    () => panel,
  );
}

/** How much wider the photo content area is than BASE_WIDTH (≥ 1); matches Shell's layout. */
export function wideFactor(width: number) {
  const sidebar = width >= 1024 ? 248 : 76;
  const padding = width >= 1280 ? 80 : 64;
  const content = Math.min(width - sidebar, MAX_WIDTH) - padding - panel;
  return Math.max(1, content / BASE_WIDTH);
}

/**
 * Tiles per row for the current layout, and a setter that respects the limits.
 * On wide screens the saved value is “columns at normal width” (kept unrounded, so ± always
 * moves by one visible column); what is shown grows with the available width.
 */
export function useGridCols(wide: boolean) {
  const p = usePhotoGrid();
  const width = useViewportWidth();
  usePanelWidth();
  if (!wide) {
    const cols = clamp(p.colsPhone, COLS_PHONE);
    const setCols = (n: number) => setPhotoGrid({ colsPhone: clamp(n, COLS_PHONE) });
    return { cols, setCols, range: COLS_PHONE };
  }
  const f = wideFactor(width);
  const range = { min: COLS_WIDE.min, max: Math.round(COLS_WIDE.max * f) };
  const cols = clamp(p.colsWide * f, range);
  const setCols = (n: number) => setPhotoGrid({ colsWide: clamp(n, range) / f });
  return { cols, setCols, range };
}
