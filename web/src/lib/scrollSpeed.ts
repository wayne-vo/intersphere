import { useSyncExternalStore } from "react";

/**
 * Tells photo tiles whether the page is being flung or scrubbed. While that is the case,
 * tiles show their blurred preview only and do not request thumbnails – otherwise every
 * tile that flies past queues a request, and the ones you stop at wait behind hundreds
 * of pictures that are long gone.
 */

const FAST = 2.5; // px per ms: above this, scrolling counts as fast
const SLOW = 0.9; // px per ms: below this, it counts as slow again
const SETTLE_MS = 140;

let fast = false;
let forced = 0;
let lastY = 0;
let lastT = 0;
let lastTarget: EventTarget | null = null;
let timer: number | undefined;
const subs = new Set<() => void>();

function set(v: boolean) {
  if (v === fast) return;
  fast = v;
  for (const f of subs) f();
}

/** Scroll position of whatever scrolled: the page, or a scroll frame (photo timeline). */
function scrollTop(target: EventTarget | null) {
  return target instanceof Element ? target.scrollTop : window.scrollY;
}

function onScroll(e: Event) {
  const now = performance.now();
  const target = e.target === document ? null : e.target;
  const y = scrollTop(target);
  const dt = now - lastT;
  // A different element (a sideways chip row, another frame) starts a fresh measurement.
  const same = target === lastTarget;
  lastTarget = target;
  if (same && dt > 0 && dt < 250) {
    const v = Math.abs(y - lastY) / dt;
    if (v > FAST) set(true);
    else if (v < SLOW && !forced) set(false);
  }
  lastY = y;
  lastT = now;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => !forced && set(false), SETTLE_MS);
}

function subscribe(f: () => void) {
  if (!subs.size) {
    lastY = window.scrollY;
    lastT = performance.now();
    lastTarget = null;
    // Capture: scroll events of elements do not bubble.
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
  }
  subs.add(f);
  return () => {
    subs.delete(f);
    if (!subs.size) document.removeEventListener("scroll", onScroll, { capture: true });
  };
}

/** True while the page scrolls too fast for thumbnails to be worth loading. */
export function useFastScroll() {
  return useSyncExternalStore(subscribe, () => fast, () => false);
}

/** Holds the "fast" state, e.g. while the timeline scrubber is dragged. */
export function holdFastScroll(on: boolean) {
  forced = Math.max(0, forced + (on ? 1 : -1));
  if (on) set(true);
  else if (!forced) set(false);
}
