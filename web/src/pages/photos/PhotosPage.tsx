import { dateText } from "@/lib/intl";
import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowDownToLine, ArrowUpToLine, CirclePlay, Copy, Folder, FolderInput, History, Layers, Search, Link2, Lock, MoreHorizontal, PencilLine, Plus, ScanText, Trash2, Upload, Users } from "lucide-react";
import { PhotoSelectionProvider, WithPhotoPanel } from "@/components/photos/Selection";
import { ShareLinkDialog, type ShareOptions } from "@/components/ShareLinkDialog";
import { useUploads } from "@/components/files/Uploads";
import { api, useConnections } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { bucketKey, foldersKey, placeholderUrl, thumb, useAlbum, useAlbumPlacement, useAlbums, useBucket, useBuckets, useIsMine, usePaged, type AlbumMember, type Asset } from "@/lib/photos";
import { AlbumPeopleDialog, AlbumPeopleLine, PartnerSettings } from "@/components/photos/Sharing";
import { AlbumFolderField, FolderList } from "@/components/photos/FolderPicker";
import { setPhotoGrid, usePhotoGrid, type TimelineView } from "@/lib/photoGrid";
import { Button, Card, Input, Modal, Notice, Segmented, Spinner, cn } from "@/components/ui";
import { GridSizeControl, GridSkeleton, GridZoom, PhotoGrid } from "@/components/photos/PhotoGrid";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { Slideshow, enterFullscreen } from "@/components/photos/Slideshow";
import { VirtualTimeline, monthId, useScrollArea } from "@/components/photos/Timeline";
import { PhotoFrame, usePhotoFrame } from "@/components/photos/Frame";
import { BarButton, BarPanelButton, BarSelectButton, PhotoDock, PhotoSearchField, PhotoTopBar, ROUND_PIN, SECTIONS, TextTabs, useLiveMonth, type PhotoSection } from "@/components/photos/PhoneChrome";
import { usePref, usePrefs } from "@/lib/prefs";
import { useIsDesktop } from "@/components/files/FileCollection";
import { PinButton } from "@/components/PinButton";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { FoldersRoot } from "./Folders";
import { People } from "./People";
import { TextMatches, textSearchKey, textSearchPath, useTextMatches } from "@/components/photos/TextMatches";
import { SearchMatches, useSearchMatches } from "@/components/photos/SearchMatches";

type Tab = PhotoSection;

/** Loaded on first use: the map library is large. */
const PhotoMap = lazy(() => import("@/components/photos/PhotoMap").then((m) => ({ default: m.PhotoMap })));

export function useImmichConnected() {
  const { data, isLoading } = useConnections();
  return { isLoading, connected: !!data?.find((c) => c.service === "immich" && c.connected) };
}

export function PhotosPage() {
  const { isLoading, connected } = useImmichConnected();
  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;
  return <PhotosInner />;
}

function PhotosInner() {
  return <PhotoBrowser />;
}

/** Search text in the URL (?q=), typed with a short delay. */
function useSearchQuery() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const [query, setQuery] = useState(q);
  useEffect(() => {
    const h = window.setTimeout(() => {
      if (query === q) return;
      const next = new URLSearchParams(params);
      if (query.trim()) next.set("q", query.trim());
      else next.delete("q");
      setParams(next, { replace: true });
    }, 450);
    return () => window.clearTimeout(h);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps
  return { q, query, setQuery, params, setParams };
}

/**
 * One layout for every screen (components/photos/PhoneChrome.tsx): bar on top, photos fill the
 * rest in their own frame, section dock at the bottom. iPad and desktop add the large title, a
 * search field, upload, drag & drop and the info panel next to the frame.
 */
function PhotoBrowser() {
  const { t, locale } = useT();
  const desktop = useIsDesktop();
  const { q, query, setQuery, params } = useSearchQuery();
  const tab = (params.get("tab") as Tab | null) ?? "timeline";
  const [searching, setSearching] = useState(!!q);
  const [sheet, setSheet] = useState(false);
  const [picking, setPicking] = useState(false);
  const { view } = usePhotoGrid();
  const month = useLiveMonth();
  const buckets = useBuckets();
  const [newestLast] = usePref(NEWEST_LAST_PREF, false);
  const total = buckets.data?.reduce((n, b) => n + b.count, 0);
  const dock = <PhotoDock current={tab} />;
  const timelineGrid = tab === "timeline" && (view === "days" || view === "all");
  // The info panel where single photos are shown: search, favourites and the day/all timeline.
  const inspector = desktop && (!!q || tab === "favorites" || timelineGrid);

  const section = SECTIONS.find((s) => s.key === tab) ?? SECTIONS[0];
  const title =
    q && desktop
      ? t("photos.searchTitle")
      : tab === "timeline"
        ? timelineGrid && month
          ? dateText(new Date(month), locale, { month: "long", year: "numeric", timeZone: "UTC" })
          : t("nav.photos")
        : t(section.label);
  const subtitle = tab === "timeline" && total !== undefined ? t("photos.items", { n: formatNumber(total, locale) }) : undefined;

  const closeSearch = () => {
    setQuery("");
    setSearching(false);
  };

  return (
    <PhotoSelectionProvider key={tab + q} inspector={inspector}>
      <PhotoDropZone className="-mx-4 sm:mx-0">
        {searching && !desktop ? (
          <div className="mb-2 flex items-center gap-2 px-4">
            <PhotoSearchField value={query} onChange={setQuery} autoFocus className="flex-1" />
            <button onClick={closeSearch} className="shrink-0 text-[15px] font-semibold text-accent">
              {t("common.cancel")}
            </button>
          </div>
        ) : (
          <PhotoTopBar
            title={title}
            subtitle={subtitle}
            actions={
              <>
                {desktop ? (
                  <PhotoSearchField value={query} onChange={setQuery} className="w-56 lg:w-72" />
                ) : (
                  <BarButton label={t("photos.search")} onClick={() => setSearching(true)}>
                    <Search />
                  </BarButton>
                )}
                {desktop && <BarPanelButton />}
                {(tab === "timeline" || tab === "favorites" || !!q) && <BarSelectButton />}
                {desktop && <PhotoUploadButton round />}
                <BarButton label={t("photos.options")} onClick={() => setSheet(true)}>
                  <MoreHorizontal />
                </BarButton>
              </>
            }
            below={
              tab === "timeline" && !q ? (
                <div className="flex items-center justify-between gap-1">
                  <TextTabs<TimelineView>
                    value={view}
                    onChange={(v) => setPhotoGrid({ view: v })}
                    options={[
                      { value: "years", label: t("photos.view.years") },
                      { value: "months", label: t("photos.view.months") },
                      { value: "days", label: t("photos.view.days") },
                      { value: "all", label: t("photos.view.all") },
                    ]}
                  />
                  <span className="flex shrink-0 items-center gap-1.5">
                    <Link
                      to="/photos/reviews"
                      className="hidden h-8 items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-muted transition hover:text-fg active:scale-95 md:flex"
                    >
                      <History className="size-4 shrink-0" />
                      {t("reviews.title")}
                    </Link>
                    <Link
                      to="/photos/sort"
                      aria-label={t("sort.title")}
                      title={t("sort.title")}
                      className="bg-accent-gradient flex h-8 w-9 shrink-0 items-center justify-center gap-1.5 rounded-full text-[13.5px] font-semibold text-accent-fg transition hover:brightness-110 active:scale-95 md:w-auto md:px-3.5"
                    >
                      <Layers className="size-4 shrink-0" />
                      <span className="hidden md:inline">{t("sort.title")}</span>
                    </Link>
                  </span>
                </div>
              ) : undefined
            }
          />
        )}
        <WithPhotoPanel>
          {q ? (
            <PhotoFrame key={"q" + q} footer={dock}>
              <SearchResults q={q} />
            </PhotoFrame>
          ) : tab === "timeline" ? (
            <Timeline footer={dock} />
          ) : tab === "map" ? (
            <PhotoFrame key="map" footer={dock}>
              <Suspense fallback={<Spinner className="mx-4" />}>
                <PhotoMap />
              </Suspense>
            </PhotoFrame>
          ) : (
            <PhotoFrame key={tab} footer={picking ? undefined : dock} stickBottom={newestLast && tab === "favorites"}>
              <div className="pt-1">
                {tab === "albums" ? (
                  <Albums />
                ) : tab === "folders" ? (
                  <FoldersRoot />
                ) : tab === "people" ? (
                  <People onSelecting={setPicking} />
                ) : (
                  <PagedGrid queryKey={["photos", "favorites"]} path="/photos/favorites" empty={t("photos.noFavorites")} phone reversed={newestLast} />
                )}
              </div>
            </PhotoFrame>
          )}
        </WithPhotoPanel>
      </PhotoDropZone>
      <PhotoOptionsSheet open={sheet} onClose={() => setSheet(false)} grid={timelineGrid || tab === "favorites" || !!q} partners={tab === "timeline" && !q} />
    </PhotoSelectionProvider>
  );
}

/** Places outside the timeline (pages/photos/Cleanup.tsx). */
const CLEANUP_LINKS = [
  { to: "/photos/duplicates", label: "photos.duplicates", icon: Copy },
  { to: "/photos/archive", label: "photos.archive", icon: Archive },
  { to: "/photos/locked", label: "photos.lockedShort", icon: Lock },
  { to: "/photos/trash", label: "photos.trash", icon: Trash2 },
] as const;

/** "…" on phones: upload, order, tile size, document photos – things that do not need a permanent button. */
export function PhotoOptionsSheet({
  open,
  onClose,
  grid,
  albumId,
  partners = false,
  onSlideshow,
  sortHref = "/photos/sort",
}: {
  open: boolean;
  onClose: () => void;
  grid: boolean;
  albumId?: string;
  /** The timeline: offers whose photos appear in it. */
  partners?: boolean;
  /** Offers "Diashow" for the photos of this page. */
  onSlideshow?: () => void;
  /** Where "Aussortieren" leads: the overview, or straight to this album's/folder's photos. */
  sortHref?: string;
}) {
  const { t } = useT();
  const [newestLast, setNewestLast] = usePref(NEWEST_LAST_PREF, false);
  const conns = useConnections();
  const paperless = !!conns.data?.find((c) => c.service === "paperless" && c.connected);
  const row = "flex items-center justify-between gap-3 py-2.5";
  return (
    <Modal open={open} onClose={onClose} title={t("photos.options")}>
      <div className="space-y-1">
        {/* Label above the switch: both labels side by side do not fit next to it on an iPhone. */}
        <div className="space-y-2 py-2.5">
          <span className="block text-[15px] font-medium">{t("photos.order")}</span>
          <Segmented<"first" | "last">
            className="flex w-full"
            value={newestLast ? "last" : "first"}
            onChange={(v) => setNewestLast(v === "last")}
            options={[
              { value: "first", label: t("photos.order.newestFirst"), icon: <ArrowUpToLine className="size-4" /> },
              { value: "last", label: t("photos.order.newestLast"), icon: <ArrowDownToLine className="size-4" /> },
            ]}
          />
        </div>
        {grid && (
          <div className={row}>
            <span className="text-[15px] font-medium">{t("photos.tileSize")}</span>
            <GridSizeControl />
          </div>
        )}
        {partners && <PartnerSettings />}
        <div className="grid gap-2 pt-3">
          <PhotoUploadButton albumId={albumId} wide onPicked={onClose} />
          {onSlideshow && (
            <button onClick={() => (onClose(), onSlideshow())} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-line bg-surface text-[14.5px] font-semibold">
              <CirclePlay className="size-4" />
              {t("slideshow.title")}
            </button>
          )}
          <Link to={sortHref} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-line bg-surface text-[14.5px] font-semibold">
            <Layers className="size-4" />
            {t("sort.title")}
          </Link>
          {!albumId && (
            <Link to="/photos/reviews" onClick={onClose} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-line bg-surface text-[14.5px] font-semibold">
              <History className="size-4" />
              {t("reviews.title")}
            </Link>
          )}
          {paperless && !albumId && (
            <Link to="/photos/documents" onClick={onClose} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-line bg-surface text-[14.5px] font-semibold">
              <ScanText className="size-4" />
              {t("docPhotos.chip")}
            </Link>
          )}
        </div>
        {!albumId && (
          <div className="grid grid-cols-2 gap-2">
            {CLEANUP_LINKS.map(({ to, label, icon: Icon }) => (
              <Link key={to} to={to} onClick={onClose} className="flex h-11 min-w-0 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-2 text-[14.5px] font-semibold">
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{t(label)}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Picks photos/videos (the photo library on iPhone/iPad) and uploads them to Immich. */
function PhotoUploadButton({ albumId, round, wide, onPicked }: { albumId?: string; round?: boolean; wide?: boolean; onPicked?: () => void }) {
  const { t } = useT();
  const { uploadPhotos } = useUploads();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept="image/*,video/*"
        onChange={(e) => {
          uploadPhotos(Array.from(e.target.files ?? []), albumId);
          e.target.value = "";
          onPicked?.();
        }}
      />
      {round ? (
        <BarButton label={t("photos.upload")} onClick={() => input.current?.click()}>
          <Upload />
        </BarButton>
      ) : wide ? (
        <Button size="lg" variant="primary" className="w-full" icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>
          {t("photos.upload")}
        </Button>
      ) : (
        <Button size="sm" icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>
          {t("photos.upload")}
        </Button>
      )}
    </>
  );
}

/** Drop photos and videos from the desktop anywhere on the page. */
function PhotoDropZone({ children, className, albumId }: { children: React.ReactNode; className?: string; albumId?: string }) {
  const { t } = useT();
  const { uploadPhotos } = useUploads();
  const [over, setOver] = useState(false);
  return (
    <div
      className={className}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setOver(false);
        uploadPhotos(
          Array.from(e.dataTransfer.files).filter((f) => /^(image|video)\//.test(f.type) || /\.(heic|heif|dng|mov)$/i.test(f.name)),
          albumId,
        );
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-accent/15 backdrop-blur-[2px]">
          <div className="rounded-3xl border-2 border-dashed border-accent bg-surface px-8 py-6 text-center shadow-float">
            <Upload className="mx-auto mb-2 size-8 text-accent" />
            <div className="font-display text-lg font-bold">{t("photos.dropHere")}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Search results: folders and albums by name first (tap opens them), then photos with the text in the
 * picture (`&in=text` shows only those), then the photos Immich's smart search finds. Lists of folders and albums always start at the top.
 */
function SearchResults({ q }: { q: string }) {
  const { t } = useT();
  const [params, setParams] = useSearchParams();
  const onlyText = params.get("in") === "text";
  const matches = useSearchMatches(q);
  const inText = !!useTextMatches(q).data?.pages[0]?.items.length;
  const show = (mode: "all" | "text") => {
    const next = new URLSearchParams(params);
    if (mode === "text") next.set("in", "text");
    else next.delete("in");
    setParams(next, { replace: true });
  };
  const tabs = (inText || onlyText) && (
    <div className="mb-3 px-3 sm:px-0">
      <TextTabs<"all" | "text">
        value={onlyText ? "text" : "all"}
        onChange={show}
        options={[
          { value: "all", label: t("find.everything") },
          { value: "text", label: t("find.text") },
        ]}
      />
    </div>
  );
  if (onlyText)
    return (
      <div className="pt-1">
        {tabs}
        <PagedGrid queryKey={textSearchKey(q)} path={textSearchPath(q)} empty={t("find.noText")} phone />
      </div>
    );
  return (
    <div className="pt-1">
      {tabs}
      <SearchMatches text={q} />
      <TextMatches q={q} />
      {(matches.any || inText) && <h2 className="mb-2 px-4 font-display text-[18px] font-extrabold tracking-tight sm:px-0">{t("photos.searchPhotos")}</h2>}
      <PagedGrid queryKey={["photos", "search", q]} path={`/photos/search?q=${encodeURIComponent(q)}`} empty={matches.any ? t("photos.noPhotoResults") : t("photos.noResults")} phone />
    </div>
  );
}

// ---- Timeline -----------------------------------------------------------------------

type Bucket = { bucket: string; count: number };
const yearId = (year: string) => `y-${year}`;

/** Becomes true once the element is near the visible area – the window or the photo frame – and stays true. */
function useNearViewport<T extends HTMLElement>(initial = false, margin = "800px") {
  const ref = useRef<T>(null);
  const root = usePhotoFrame()?.scroller ?? null;
  const [near, setNear] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setNear(true), { root, rootMargin: `${margin} 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, [near, margin, root]);
  return [ref, near] as const;
}

/** Per user (synced across devices): newest photos at the bottom, opening at the end – like iCloud Photos. */
export const NEWEST_LAST_PREF = "photos.newestLast";

/** The timeline in its photo frame; the view switch is in the top bar, order and tile size in the "…" sheet. */
function Timeline({ footer }: { footer?: React.ReactNode }) {
  const { t } = useT();
  const buckets = useBuckets();
  const prefs = usePrefs();
  const [newestLast] = usePref(NEWEST_LAST_PREF, false);

  if (buckets.isLoading || prefs.isLoading) return <GridSkeleton count={24} />;
  if (buckets.isError) return <Notice tone="danger">{errorMessage(t, buckets.error)}</Notice>;
  if (!buckets.data?.length) return <Empty text={t("photos.empty")} />;
  // Newest at the bottom: the frame opens at the end.
  return <TimelineBody key={String(newestLast)} buckets={buckets.data} reversed={newestLast} footer={footer} />;
}

function TimelineBody({ buckets, reversed, footer }: { buckets: Bucket[]; reversed: boolean; footer?: React.ReactNode }) {
  const qc = useQueryClient();
  const { view } = usePhotoGrid();
  const [viewer, setViewer] = useState<{ list: Asset[]; index: number } | null>(null);
  const [jump, setJump] = useState<string | null>(null);

  /** Swipe across all months that are already loaded, in the order they are shown. */
  const open = (bucket: string, index: number) => {
    const all: Asset[] = [];
    let offset = 0;
    for (const b of reversed ? [...buckets].reverse() : buckets) {
      const raw = qc.getQueryData<Asset[]>(bucketKey(b.bucket)) ?? [];
      const list = reversed ? [...raw].reverse() : raw;
      if (b.bucket === bucket) offset = all.length;
      all.push(...list);
    }
    setViewer({ list: all, index: offset + index });
  };
  const show = (v: TimelineView, target: string | null = null) => {
    setPhotoGrid({ view: v });
    setJump(target);
  };

  return (
    <div>
      {/* A tapped year/month is scrolled to – then the frame must not cling to its end. */}
      <PhotoFrame key={view} stickBottom={reversed && !jump} footer={footer}>
        {view === "years" ? (
          <YearsView buckets={buckets} reversed={reversed} onPick={(y) => show("months", yearId(y))} />
        ) : view === "months" ? (
          <MonthsView buckets={buckets} reversed={reversed} onPick={(b) => show("days", monthId(b))} />
        ) : (
          <GridZoom>
            <VirtualTimeline buckets={buckets} byDay={view === "days"} reversed={reversed} liveTitle onOpen={open} />
          </GridZoom>
        )}
        <JumpTo target={jump} view={view} />
      </PhotoFrame>
      {viewer && <PhotoViewer assets={viewer.list} index={viewer.index} onIndex={(index) => setViewer({ ...viewer, index })} onClose={() => setViewer(null)} />}
    </div>
  );
}

/**
 * After switching views (year → months, month → days) bring what was tapped into view.
 * Page scrolling: if it is visible from the top of the page anyway (the newest year/month), stay
 * at the top so the title, search and tabs remain on screen; only targets further down are
 * scrolled to. In the photo frame the header stays anyway: the target goes to the top of the frame.
 */
function JumpTo({ target, view }: { target: string | null; view: TimelineView }) {
  const area = useScrollArea();
  useEffect(() => {
    if (!target) return;
    const go = () => {
      const el = document.getElementById(target);
      if (!el) return;
      if (area.scroller) {
        area.scrollToRel(el, 0);
        return;
      }
      const top = el.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: top < window.innerHeight * 0.7 ? 0 : top - 12 });
    };
    const h1 = window.setTimeout(go, 30);
    // Months above load and change height: scroll once more.
    const h2 = window.setTimeout(go, 700);
    return () => (window.clearTimeout(h1), window.clearTimeout(h2));
  }, [target, view, area]);
  return null;
}

function YearsView({ buckets, reversed, onPick }: { buckets: Bucket[]; reversed: boolean; onPick: (year: string) => void }) {
  const years = useMemo(() => {
    const m = new Map<string, { year: string; count: number; latest: string; months: number }>();
    for (const b of buckets) {
      const y = b.bucket.slice(0, 4);
      const cur = m.get(y);
      if (cur) (cur.count += b.count), cur.months++;
      else m.set(y, { year: y, count: b.count, latest: b.bucket, months: 1 });
    }
    const list = [...m.values()];
    return reversed ? list.reverse() : list;
  }, [buckets, reversed]);
  return (
    <div className="grid grid-cols-1 gap-3 px-4 sm:grid-cols-2 sm:px-0 lg:grid-cols-3 2xl:grid-cols-4 min-[1900px]:grid-cols-5">
      {years.map((y, i) => (
        <CoverCard key={y.year} bucket={y.latest} eager={reversed ? i >= years.length - 3 : i < 3} big title={y.year} subtitle={y.count} onClick={() => onPick(y.year)} />
      ))}
    </div>
  );
}

function MonthsView({ buckets, reversed, onPick }: { buckets: Bucket[]; reversed: boolean; onPick: (bucket: string) => void }) {
  const { locale } = useT();
  const byYear = useMemo(() => {
    const out: { year: string; months: Bucket[] }[] = [];
    for (const b of reversed ? [...buckets].reverse() : buckets) {
      const y = b.bucket.slice(0, 4);
      const last = out[out.length - 1];
      if (last?.year === y) last.months.push(b);
      else out.push({ year: y, months: [b] });
    }
    return out;
  }, [buckets, reversed]);
  return (
    <div className="space-y-7">
      {byYear.map((y, yi) => (
        <section key={y.year} id={yearId(y.year)} className="scroll-mt-2">
          <h2 className="mb-3 px-4 font-display text-[24px] font-extrabold tracking-tight sm:px-1">{y.year}</h2>
          <div className="grid grid-cols-2 gap-2.5 px-4 sm:grid-cols-3 sm:px-0 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 min-[1900px]:grid-cols-8">
            {y.months.map((b, i) => (
              <CoverCard
                key={b.bucket}
                bucket={b.bucket}
                eager={reversed ? yi === byYear.length - 1 && i >= y.months.length - 8 : yi === 0 && i < 8}
                title={dateText(new Date(b.bucket), locale, { month: "long", timeZone: "UTC" })}
                subtitle={b.count}
                onClick={() => onPick(b.bucket)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Card with the newest photo of a month as cover (loaded when it scrolls near). */
function CoverCard({
  bucket,
  title,
  subtitle,
  onClick,
  eager,
  big,
}: {
  bucket: string;
  title: string;
  subtitle: number;
  onClick: () => void;
  eager?: boolean;
  big?: boolean;
}) {
  const { t, locale } = useT();
  const [ref, near] = useNearViewport<HTMLButtonElement>(!!eager);
  const q = useBucket(bucket, near);
  // Prefer a photo over a video as cover.
  const cover = q.data?.find((a) => a.type === "IMAGE") ?? q.data?.[0];
  const blur = placeholderUrl(cover?.thumbhash);
  return (
    <button
      ref={ref}
      onClick={onClick}
      className={cn(
        "group relative overflow-hidden rounded-2xl bg-surface-2 bg-cover bg-center text-left shadow-card",
        big ? "aspect-[4/3]" : "aspect-square",
      )}
      style={blur ? { backgroundImage: `url(${blur})` } : undefined}
    >
      {cover && (
        <img
          src={thumb(cover.id, big ? "preview" : "thumbnail")}
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          className="absolute inset-0 size-full object-cover transition duration-500 group-hover:scale-[1.04]"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/5 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 p-3.5 text-white">
        <div className={cn("font-display leading-tight font-extrabold tracking-tight drop-shadow", big ? "text-[30px]" : "text-[17px]")}>{title}</div>
        <div className="text-[12.5px] font-medium text-white/85">{t("photos.items", { n: formatNumber(subtitle, locale) })}</div>
      </div>
    </button>
  );
}

// ---- Paged grids (favourites, search, people) ---------------------------------------

/**
 * Pages of photos (favourites, search, a person), newest first from the server.
 * `phone`: inside a PhotoFrame, no size control (it is in the "…" sheet).
 * `reversed`: newest at the bottom – older pages load when scrolling up, the view stays put.
 */
export function PagedGrid({
  queryKey,
  path,
  empty,
  phone = false,
  reversed = false,
  viewerTools,
}: {
  queryKey: readonly unknown[];
  path: string;
  empty: string;
  phone?: boolean;
  reversed?: boolean;
  viewerTools?: (asset: Asset) => React.ReactNode;
}) {
  const { t } = useT();
  const q = usePaged(queryKey, path);
  const frame = usePhotoFrame();
  const sentinel = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  const items = useMemo(() => {
    const all = q.data?.pages.flatMap((p) => p.items) ?? [];
    return reversed ? all.reverse() : all;
  }, [q.data, reversed]);
  // Photos can leave the list while the viewer is open (restored from the trash): stay inside it.
  useEffect(() => {
    if (viewer !== null && viewer >= items.length) setViewer(items.length ? items.length - 1 : null);
  }, [viewer, items.length]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage(), {
      root: frame?.scroller ?? null,
      rootMargin: "800px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [q, frame]);

  // Older photos were added above: keep the distance to the end, so nothing jumps.
  const fromEnd = useRef(0);
  const scroller = frame?.scroller;
  useEffect(() => {
    if (!reversed || !scroller) return;
    const on = () => (fromEnd.current = scroller.scrollHeight - scroller.scrollTop);
    on();
    scroller.addEventListener("scroll", on, { passive: true });
    return () => scroller.removeEventListener("scroll", on);
  }, [reversed, scroller]);
  useLayoutEffect(() => {
    if (!reversed || !scroller || frame?.stuck()) return;
    scroller.scrollTop = scroller.scrollHeight - fromEnd.current;
  }, [items.length, reversed, scroller, frame]);

  if (q.isLoading) return <GridSkeleton count={24} />;
  if (q.isError) return <Notice tone="danger">{errorMessage(t, q.error)}</Notice>;
  if (!items.length) return <Empty text={empty} />;
  const more = (
    <>
      <div ref={sentinel} className="h-8" />
      {q.isFetchingNextPage && <Spinner className="mx-auto" />}
    </>
  );
  return (
    <>
      {!phone && (
        <div className="mb-3 flex justify-end px-4 sm:px-0">
          <GridSizeControl />
        </div>
      )}
      {reversed && more}
      <GridZoom>
        <PhotoGrid assets={items} onOpen={setViewer} />
      </GridZoom>
      {!reversed && more}
      {viewer !== null && <PhotoViewer assets={items} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} tools={viewerTools} />}
    </>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <div className="px-4 sm:px-0">
      <Card className="px-6 py-14 text-center text-[14.5px] text-muted">{text}</Card>
    </div>
  );
}

// ---- Albums -----------------------------------------------------------------------------

/** The album list always starts at the top with the newest albums ("newest at the bottom" is for photos, not lists). */
function Albums() {
  const { t, locale } = useT();
  const albums = useAlbums();
  const placed = useAlbumPlacement().data?.albums;
  const list = albums.data ?? [];
  const isMine = useIsMine();
  if (albums.isLoading) return <Spinner className="mx-4" />;
  if (albums.isError) return <Notice tone="danger">{errorMessage(t, albums.error)}</Notice>;
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 sm:px-0 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 min-[1900px]:grid-cols-8">
      <NewAlbumTile />
      {list.map((a) => (
        <Link key={a.id} to={`/photos/albums/${a.id}`} className="group min-w-0">
          <div className="aspect-square overflow-hidden rounded-2xl bg-surface-2 shadow-card">
            {a.cover && <img src={thumb(a.cover)} alt="" loading="lazy" className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" />}
          </div>
          <div className="mt-2 truncate text-[14px] font-semibold">{a.name}</div>
          <div className="truncate text-[12px] text-subtle">
            {t("photos.items", { n: formatNumber(a.count, locale) })}
            {a.end && ` · ${dateText(new Date(a.end), locale, { month: "short", year: "numeric" })}`}
          </div>
          {a.owner && !isMine(a.owner.id) && (
            <div className="flex items-center gap-1 truncate text-[12px] text-subtle">
              <Users className="size-3 shrink-0" />
              <span className="truncate">{t("photos.from", { name: a.owner.name })}</span>
            </div>
          )}
          {placed?.[a.id] && (
            <div className="flex items-center gap-1 truncate text-[12px] text-subtle">
              <Folder className="size-3 shrink-0" />
              <span className="truncate">{placed[a.id].name}</span>
            </div>
          )}
        </Link>
      ))}
    </div>
  );
}

export function AlbumPage() {
  const { t, locale } = useT();
  const id = useParams().id!;
  const navigate = useNavigate();
  const album = useAlbum(id);
  const [show, setShow] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);
  const { isLoading, connected } = useImmichConnected();
  const desktop = useIsDesktop();
  const [newestLast] = usePref(NEWEST_LAST_PREF, false);
  const [sheet, setSheet] = useState(false);
  const back = useBack("/photos?tab=albums");
  // The album in the chosen order (newest at the bottom: oldest first, opening at the end).
  const assets = useMemo(() => {
    const list = album.data?.assets ?? [];
    return newestLast ? [...list].reverse() : list;
  }, [album.data, newestLast]);
  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;
  return (
    <PhotoSelectionProvider albumId={id} inspector={desktop}>
      <PhotoDropZone className="-mx-4 sm:mx-0" albumId={id}>
        <PhotoTopBar
          back={{ label: t("photos.albums"), onClick: back }}
          title={album.data?.name ?? " "}
          subtitle={album.data ? t("photos.items", { n: formatNumber(album.data.count, locale) }) : t("common.loading")}
          actions={
            <>
              {desktop && album.data && <PinButton spec={{ kind: "album", target: id, label: album.data.name }} className={ROUND_PIN} />}
              {desktop && <BarPanelButton />}
              <BarSelectButton />
              {desktop && !!album.data?.assets.length && (
                <BarButton label={t("sort.title")} onClick={() => navigate(`/photos/sort?album=${id}`)}>
                  <Layers />
                </BarButton>
              )}
              {desktop && <PhotoUploadButton albumId={id} round />}
              <BarButton label={t("photos.options")} onClick={() => setSheet(true)}>
                <MoreHorizontal />
              </BarButton>
              {album.data && <AlbumMenu id={id} name={album.data.name} members={album.data.members} round />}
            </>
          }
        />
        <WithPhotoPanel>
          <PhotoFrame stickBottom={newestLast} footer={<PhotoDock current="albums" />}>
            <AlbumFolderLine id={id} />
            {album.data && <AlbumPeopleLine id={id} members={album.data.members} />}
            {album.data?.description && <p className="mb-3 px-4 text-[14px] text-muted sm:px-0">{album.data.description}</p>}
            {album.isError ? (
              <Notice tone="danger">{errorMessage(t, album.error)}</Notice>
            ) : album.data ? (
              <GridZoom>
                <PhotoGrid assets={assets} onOpen={setViewer} />
              </GridZoom>
            ) : (
              <GridSkeleton />
            )}
          </PhotoFrame>
        </WithPhotoPanel>
      </PhotoDropZone>
      <PhotoOptionsSheet open={sheet} onClose={() => setSheet(false)} grid albumId={id} sortHref={`/photos/sort?album=${id}`} onSlideshow={assets.length > 1 ? () => (enterFullscreen(), setShow(true)) : undefined} />
      {show && <Slideshow assets={assets} start={0} onClose={() => setShow(false)} />}
      {viewer !== null && album.data && <PhotoViewer assets={assets} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </PhotoSelectionProvider>
  );
}

/** "Liegt in: Familie › Urlaub" – the folder the album lies in, as a link (like a path in a file manager). */
function AlbumFolderLine({ id }: { id: string }) {
  const { t } = useT();
  const placed = useAlbumPlacement().data?.albums[id];
  return (
    <p className="mb-3 flex min-w-0 items-center gap-1.5 px-4 text-[13px] text-subtle sm:px-0">
      <Folder className="size-3.5 shrink-0" />
      {placed ? (
        <>
          <span className="shrink-0">{t("photos.albumInFolder")}</span>
          <Link to={`/photos/folders/${placed.id}`} className="truncate font-semibold text-muted hover:text-fg">
            {placed.path.split("/").join(" › ")}
          </Link>
        </>
      ) : (
        <span>{t("photos.albumNoFolder")}</span>
      )}
    </p>
  );
}

/** "Neues Album": name and folder (preset when created from inside a folder). */
export function NewAlbumTile({ folderId = null, row = false }: { folderId?: string | null; row?: boolean }) {
  const { t } = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [folder, setFolder] = useState<string | null>(folderId);
  const create = useMutation({
    mutationFn: () => api<{ id: string }>("/photos/albums", { body: { name: name.trim(), folderId: folder } }),
    onSuccess: (a) => {
      void qc.invalidateQueries({ queryKey: ["photos"] });
      navigate(`/photos/albums/${a.id}`);
    },
  });
  return (
    <>
      {row ? (
        <button
          onClick={() => (setFolder(folderId), setOpen(true))}
          className="flex h-12 w-full items-center gap-3 px-4 text-left text-[14px] font-semibold text-accent transition hover:bg-surface-2 md:px-3"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border-2 border-dashed border-line-strong">
            <Plus className="size-4" />
          </span>
          {t("photos.newAlbum")}
        </button>
      ) : (
        <button onClick={() => (setFolder(folderId), setOpen(true))} className="group min-w-0 self-start text-left">
          <div className="flex aspect-square items-center justify-center rounded-2xl border-2 border-dashed border-line-strong text-subtle transition group-hover:border-accent group-hover:text-accent">
            <Plus className="size-9" />
          </div>
          <div className="mt-2 truncate text-[14px] font-semibold">{t("photos.newAlbum")}</div>
        </button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t("photos.newAlbum")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("photos.newAlbumName")} autoFocus />
          <AlbumFolderField value={folder} onChange={setFolder} />
          {folder && <p className="text-[13px] text-subtle">{t("photos.newAlbumEmptyHint")}</p>}
          {create.error && <Notice tone="danger">{errorMessage(t, create.error)}</Notice>}
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={create.isPending} disabled={!name.trim()}>
            {t("photos.create")}
          </Button>
        </form>
      </Modal>
    </>
  );
}

/** Rename, share and delete an album. */
function AlbumMenu({ id, name, members, round }: { id: string; name: string; members: AlbumMember[]; round?: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"menu" | "rename" | "share" | "people" | "delete" | "folder" | null>(null);
  const mine = useIsMine()(members.find((m) => m.role === "owner")?.id);
  const [value, setValue] = useState(name);
  const placed = useAlbumPlacement(dialog === "folder").data?.albums[id];
  const toFolder = useMutation({
    mutationFn: (folderId: string | null) => api("/photos/folders/albums", { method: "PUT", body: { albumIds: [id], folderId } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: foldersKey });
      setDialog(null);
    },
  });
  const rename = useMutation({
    mutationFn: () => api(`/photos/albums/${id}`, { method: "PATCH", body: { name: value.trim() } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["photos"] });
      setDialog(null);
    },
  });
  const del = useMutation({
    mutationFn: () => api(`/photos/albums/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["photos", "albums"] });
      navigate("/photos?tab=albums", { replace: true });
    },
  });
  const row = "flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-medium hover:bg-surface-2 [&>svg]:size-5";
  return (
    <>
      {round ? (
        <BarButton label={t("files.actions")} onClick={() => setDialog("menu")}>
          <PencilLine />
        </BarButton>
      ) : (
        <button onClick={() => setDialog("menu")} className="rounded-xl border border-line bg-surface p-2 text-muted hover:text-fg" aria-label={t("files.actions")}>
          <MoreHorizontal className="size-4" />
        </button>
      )}
      <Modal open={dialog === "menu"} onClose={() => setDialog(null)} title={name}>
        <div className="overflow-hidden rounded-2xl border border-line">
          <button className={row} onClick={() => (setValue(name), setDialog("rename"))}>
            <PencilLine className="text-muted" />
            {t("files.rename")}
          </button>
          <button className={cn(row, "border-t border-line")} onClick={() => (toFolder.reset(), setDialog("folder"))}>
            <FolderInput className="text-muted" />
            {t("photos.albumToFolder")}
          </button>
          <button className={cn(row, "border-t border-line")} onClick={() => setDialog("people")}>
            <Users className="text-muted" />
            {t(mine ? "photos.shareWithPeople" : "photos.sharedAlbum")}
          </button>
          <button className={cn(row, "border-t border-line")} onClick={() => setDialog("share")}>
            <Link2 className="text-muted" />
            {t("share.link")}
          </button>
          {mine && (
            <button className={cn(row, "border-t border-line text-danger")} onClick={() => setDialog("delete")}>
              <Trash2 />
              {t("photos.deleteAlbum")}
            </button>
          )}
        </div>
      </Modal>
      <Modal open={dialog === "rename"} onClose={() => setDialog(null)} title={t("files.rename")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) rename.mutate();
          }}
        >
          <Input value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
          {rename.error && <Notice tone="danger">{errorMessage(t, rename.error)}</Notice>}
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={rename.isPending} disabled={!value.trim()}>
            {t("common.save")}
          </Button>
        </form>
      </Modal>
      <Modal open={dialog === "folder"} onClose={() => !toFolder.isPending && setDialog(null)} title={t("photos.albumToFolder")}>
        <p className="mb-3 text-[13px] text-subtle">{t("photos.albumToFolderHint")}</p>
        {toFolder.error && <Notice tone="danger">{errorMessage(t, toFolder.error)}</Notice>}
        {toFolder.isPending ? (
          <Spinner className="mx-auto my-6" />
        ) : (
          <FolderList top={!!placed} topLabel={t("photos.albumNoFolderPick")} onPick={(target) => target !== (placed?.id ?? null) && toFolder.mutate(target)} />
        )}
      </Modal>
      <Modal open={dialog === "delete"} onClose={() => setDialog(null)} title={t("photos.deleteAlbum")}>
        <p className="mb-5 text-[14.5px] text-muted">{t("photos.deleteAlbumConfirm", { name })}</p>
        {del.error && <Notice tone="danger">{errorMessage(t, del.error)}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDialog(null)}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
            {t("photos.deleteAlbum")}
          </Button>
        </div>
      </Modal>
      {dialog === "people" && <AlbumPeopleDialog id={id} members={members} onClose={() => setDialog(null)} />}
      {dialog === "share" && (
        <ShareLinkDialog
          title={t("share.link")}
          subject={name}
          create={(opts: ShareOptions) => api<{ url: string }>("/photos/share", { body: { ...opts, albumId: id } })}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

/** Back to where the user came from, or to `to` when the page was opened directly. */
export function useBack(to: string) {
  const navigate = useNavigate();
  return () => (window.history.length > 1 ? navigate(-1) : navigate(to));
}
