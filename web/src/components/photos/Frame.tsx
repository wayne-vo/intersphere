import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * A scroll frame of its own for the photo timeline (used for "newest at the bottom", like
 * iCloud Photos): title, search, tabs and the view switch stay where they are, only the
 * photos scroll. The frame fills the window from where it starts down to the tab bar.
 *
 * With `stickBottom` the frame starts at the bottom and stays there while the content above
 * grows (months load, heights become exact) – until the user scrolls away from the end.
 */

type Frame = {
  scroller: HTMLDivElement;
  /** Layer above the scroll area that does not scroll (the scrubber lives there). */
  overlay: HTMLDivElement | null;
  /** True while the frame is held at its end. */
  stuck: () => boolean;
  toBottom: () => void;
  /** A bar floats over the bottom of the frame. */
  footer: boolean;
};

const Ctx = createContext<Frame | null>(null);

/** Room left under the content so the newest photos are not hidden behind the floating bar. */
const FOOTER_SPACE = 64;

/** The surrounding photo frame, or null when the page (window) scrolls. */
export function usePhotoFrame() {
  return useContext(Ctx);
}

/** Space the frame keeps free at the bottom: the docked tab bar on phones, a margin elsewhere. */
function bottomReserve() {
  const bar = document.getElementById("tabbar");
  // Hidden (display: none) from md on: then offsetHeight is 0.
  const h = bar?.offsetHeight ?? 0;
  return h ? h + 4 : window.innerWidth >= 740 ? 24 : 12;
}

export function PhotoFrame({ children, stickBottom = false, footer }: { children: ReactNode; stickBottom?: boolean; footer?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [overlay, setOverlay] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const stuck = useRef(stickBottom);

  // The page itself must not scroll: no bottom padding, frame height = rest of the window.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add("photo-frame-page");
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    const measure = () => {
      const el = box.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const h = Math.max(240, Math.floor(window.innerHeight - top - bottomReserve()));
      setHeight(h);
      root.style.setProperty("--photo-frame-end", `${top + h}px`);
    };
    measure();
    // The header above can change height (fonts, wrapping toolbar).
    const ro = new ResizeObserver(measure);
    if (box.current?.parentElement) ro.observe(box.current.parentElement);
    // Things above the frame (search field opened, chips wrapped) move it down without resizing its parent.
    const main = box.current?.closest("main");
    if (main) ro.observe(main);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      root.classList.remove("photo-frame-page");
      root.style.removeProperty("--photo-frame-end");
    };
  }, []);

  const toBottom = useCallback(() => {
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [scroller]);

  // Track whether the user is at the end; keep it there when the frame or its content resizes.
  useEffect(() => {
    if (!scroller || !stickBottom) return;
    const onScroll = () => {
      stuck.current = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
    };
    const keep = () => stuck.current && (scroller.scrollTop = scroller.scrollHeight);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(keep);
    ro.observe(scroller);
    if (scroller.firstElementChild) ro.observe(scroller.firstElementChild);
    keep();
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, [scroller, stickBottom]);

  const frame: Frame | null = scroller ? { scroller, overlay, stuck: () => stickBottom && stuck.current, toBottom, footer: !!footer } : null;

  return (
    <div ref={box} className="relative" style={{ height: height ?? "60vh" }}>
      <div ref={setScroller} className="h-full overflow-x-hidden overflow-y-auto overscroll-contain">
        {/* Stable wrapper: its size tells when the content above the end has grown. */}
        <div style={footer ? { paddingBottom: FOOTER_SPACE } : undefined}>{frame && <Ctx.Provider value={frame}>{children}</Ctx.Provider>}</div>
      </div>
      <div ref={setOverlay} className="pointer-events-none absolute inset-0" />
      {footer && <div className="@container absolute inset-x-2 bottom-2 z-30 flex justify-center">{footer}</div>}
    </div>
  );
}
