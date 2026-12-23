import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { AttributionControl, Map as MapLibre, Marker, NavigationControl, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import Supercluster from "supercluster";
import { X } from "lucide-react";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { thumb, usePhotoMap, type Asset, type PhotoMapData } from "@/lib/photos";
import { Card, Notice, Spinner } from "@/components/ui";
import { usePhotoFrame } from "./Frame";
import { Tile } from "./PhotoGrid";
import { PhotoViewer } from "./PhotoViewer";

setWorkerUrl(workerUrl);

/**
 * All photos with a place on a world map. Nearby photos form a group that shows its newest photo and their
 * number; a tap lists them, zooming in splits them up. The button on top lists everything in the visible part.
 */
export function PhotoMap() {
  const { t } = useT();
  const data = usePhotoMap();
  const overlay = usePhotoFrame()?.overlay;
  if (data.isLoading) return <Spinner className="mx-4" />;
  if (data.isError) return <Notice tone="danger">{errorMessage(t, data.error)}</Notice>;
  if (!data.data?.points.length)
    return (
      <div className="px-4 sm:px-0">
        <Card className="px-6 py-14 text-center text-[14.5px] text-muted">{t("photos.mapEmpty")}</Card>
      </div>
    );
  return overlay ? createPortal(<MapView data={data.data} />, overlay) : null;
}

/** `i`: position in the list of points, so the smallest one is the newest photo. */
type Point = { i: number };
type Group = { newest: number };

/** Where the map was left, for coming back from an album or another tab. */
let lastView: { center: [number, number]; zoom: number } | null = null;

const isDark = () => document.documentElement.classList.contains("dark");

function MapView({ data }: { data: PhotoMapData }) {
  const { t, locale } = useT();
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState<number[]>([]);
  /** Photos listed in the panel (positions in `points`). */
  const [picked, setPicked] = useState<number[] | null>(null);
  const { points, styles } = data;

  const index = useMemo(() => {
    const sc = new Supercluster<Point, Group>({
      radius: 70,
      maxZoom: 18,
      map: (p) => ({ newest: p.i }),
      reduce: (acc, p) => {
        acc.newest = Math.min(acc.newest, p.newest);
      },
    });
    return sc.load(points.map(([, lat, lon], i) => ({ type: "Feature", properties: { i }, geometry: { type: "Point", coordinates: [lon, lat] } })));
  }, [points]);

  useEffect(() => {
    if (!box.current) return;
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: box.current,
        style: isDark() ? styles.dark : styles.light,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        maxZoom: 19,
        ...(lastView ?? { bounds: boundsOf(points), fitBoundsOptions: { padding: 60, maxZoom: 11 } }),
      });
    } catch {
      setFailed(true);
      return;
    }
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new AttributionControl({ compact: true }), "top-left");
    if (window.matchMedia("(hover: hover)").matches) map.addControl(new NavigationControl({ showCompass: false }), "top-right");
    // Tiles that cannot be loaded leave a plain background; the photos stay usable.
    map.on("error", () => undefined);

    const theme = new MutationObserver(() => {
      const next = isDark() ? styles.dark : styles.light;
      if (next !== current) map.setStyle((current = next));
    });
    let current = isDark() ? styles.dark : styles.light;
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      theme.disconnect();
      const c = map.getCenter().wrap();
      lastView = { center: [c.lng, c.lat], zoom: map.getZoom() };
      mapRef.current = null;
      map.remove();
    };
  }, [styles.dark, styles.light]); // eslint-disable-line react-hooks/exhaustive-deps

  // Markers for the groups in view. They are kept by position and content, so a small move changes almost nothing.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const shown = new Map<string, Marker>();
    const update = () => {
      const b = map.getBounds();
      // supercluster answers a range across the date line itself; a whole turn or more means everything.
      const wide = b.getEast() - b.getWest() >= 360;
      const area: [number, number, number, number] = wide ? [-180, b.getSouth(), 180, b.getNorth()] : [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
      const groups = index.getClusters(area, Math.round(map.getZoom()));
      const keep = new Set<string>();
      const all: number[] = [];
      for (const g of groups) {
        const p = g.properties;
        const cluster = "cluster_id" in p;
        const newest = cluster ? p.newest : p.i;
        const members = cluster ? () => index.getLeaves(p.cluster_id, Infinity).map((l) => l.properties.i).sort((a, c) => a - c) : () => [p.i];
        all.push(...members());
        const count = cluster ? p.point_count : 1;
        const [lon, lat] = g.geometry.coordinates;
        const key = `${newest}:${count}:${lon.toFixed(4)}:${lat.toFixed(4)}`;
        keep.add(key);
        if (shown.has(key)) continue;
        const el = markerElement(points[newest][0], count > 1 ? formatNumber(count, locale) : null, t("photos.mapHere", { n: formatNumber(count, locale) }));
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          setPicked(members());
        });
        shown.set(key, new Marker({ element: el }).setLngLat([lon, lat]).addTo(map));
      }
      for (const [key, m] of shown)
        if (!keep.has(key)) {
          m.remove();
          shown.delete(key);
        }
      setVisible(all.sort((a, c) => a - c));
    };
    update();
    map.on("moveend", update);
    return () => {
      map.off("moveend", update);
      for (const m of shown.values()) m.remove();
    };
  }, [index, points, locale, t, styles.dark, styles.light]);

  if (failed)
    return (
      <div className="px-4 sm:px-0">
        <Notice tone="danger">{t("photos.mapFailed")}</Notice>
      </div>
    );
  return (
    <div className="pointer-events-auto absolute inset-0 overflow-hidden border-line bg-surface-2 sm:rounded-3xl sm:border">
      <div ref={box} className="photo-map size-full" />
      {!picked && (
        <div className="pointer-events-none absolute inset-x-3 top-2.5 flex justify-end md:justify-center">
          <button
            onClick={() => setPicked(visible)}
            disabled={!visible.length}
            className="pointer-events-auto h-9 rounded-full border border-line bg-surface px-4 text-[13.5px] font-semibold shadow-float disabled:text-subtle"
          >
            {visible.length ? t("photos.mapHere", { n: formatNumber(visible.length, locale) }) : t("photos.mapNone")}
          </button>
        </div>
      )}
      {picked && <PlacePhotos key={`${picked[0]}-${picked.length}`} ids={picked.map((i) => points[i][0])} onClose={() => setPicked(null)} />}
    </div>
  );
}

function boundsOf(points: PhotoMapData["points"]): [number, number, number, number] {
  let [w, s, e, n] = [180, 90, -180, -90];
  for (const [, lat, lon] of points) {
    w = Math.min(w, lon);
    e = Math.max(e, lon);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return [w, Math.max(s, -85), e, Math.min(n, 85)];
}

function markerElement(id: string, count: string | null, label: string) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "photo-map-marker";
  el.setAttribute("aria-label", label);
  const img = document.createElement("img");
  img.src = thumb(id);
  img.alt = "";
  img.draggable = false;
  el.append(img);
  if (count) {
    const n = document.createElement("span");
    n.textContent = count;
    el.append(n);
  }
  return el;
}

const PAGE = 60;

/** The photos of a group or of the visible area: a sheet over the lower half on phones, a column on the right from `md`. */
function PlacePhotos({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const { t, locale } = useT();
  const [viewer, setViewer] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const q = useInfiniteQuery({
    queryKey: ["photos", "map", "assets", ids],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<Asset[]>("/photos/map/assets", { body: { ids: ids.slice(pageParam, pageParam + PAGE) } }),
    getNextPageParam: (_last, _all, from) => (from + PAGE < ids.length ? from + PAGE : undefined),
    staleTime: 5 * 60_000,
  });
  const items = useMemo(() => q.data?.pages.flat() ?? [], [q.data]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  // Swiping towards the end in the viewer loads more as well.
  const nearEnd = viewer !== null && viewer >= items.length - 5;
  useEffect(() => {
    if (nearEnd && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [nearEnd, hasNextPage, isFetchingNextPage, fetchNextPage]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage || isFetchingNextPage) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && void fetchNextPage(), { root: scroller.current, rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <section className="absolute inset-x-0 bottom-0 z-10 flex h-[58%] flex-col rounded-t-3xl border-t border-line bg-surface shadow-float animate-fade-up md:inset-y-0 md:left-auto md:h-auto md:w-[340px] md:rounded-none md:border-t-0 md:border-l">
      <div className="flex h-12 shrink-0 items-center justify-between pr-2 pl-4">
        <h2 className="font-display text-[16px] font-bold">{t("photos.mapHere", { n: formatNumber(ids.length, locale) })}</h2>
        <button onClick={onClose} className="rounded-full p-2 text-muted hover:bg-surface-2 hover:text-fg" aria-label={t("common.close")}>
          <X className="size-5" />
        </button>
      </div>
      {/* Room at the end for the section dock, which floats over the frame. */}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-16">
        {q.isError && <Notice tone="danger">{errorMessage(t, q.error)}</Notice>}
        <div className="grid grid-cols-4 gap-0.5 md:grid-cols-3 md:px-2">
          {items.map((a, i) => (
            <Tile key={a.id} asset={a} square size="thumbnail" rounded={false} onClick={() => setViewer(i)} />
          ))}
        </div>
        <div ref={sentinel} className="h-4" />
        {q.isFetching && <Spinner className="mx-auto" />}
      </div>
      {viewer !== null && items[viewer] && <PhotoViewer assets={items} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </section>
  );
}
