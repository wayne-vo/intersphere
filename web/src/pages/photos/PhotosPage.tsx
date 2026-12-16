import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpToLine, ChevronLeft, Clock, Search, Folder, Heart, Images, Link2, MoreHorizontal, PencilLine, Plus, ScanText, Sparkles, Trash2, Upload, UserRound, X } from "lucide-react";
import { PhotoPanelButton, PhotoSelectionProvider, SelectButton, WithPhotoPanel } from "@/components/photos/Selection";
import { ShareLinkDialog, type ShareOptions } from "@/components/ShareLinkDialog";
import { useUploads } from "@/components/files/Uploads";
import { api, useConnections } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT, type MessageKey } from "@/lib/i18n";
import { bucketKey, personThumb, placeholderUrl, thumb, useAlbum, useAlbums, useBucket, useBuckets, usePaged, usePeople, type Asset } from "@/lib/photos";
import { setPhotoGrid, usePhotoGrid, type TimelineView } from "@/lib/photoGrid";
import { serviceColor } from "@/components/ServiceIcon";
import { Button, Card, Input, Modal, Notice, Segmented, Spinner, cn } from "@/components/ui";
import { GridSizeControl, GridSkeleton, GridZoom, PhotoGrid } from "@/components/photos/PhotoGrid";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { VirtualTimeline, monthId, useScrollArea } from "@/components/photos/Timeline";
import { PhotoFrame, usePhotoFrame } from "@/components/photos/Frame";
import { usePref, usePrefs } from "@/lib/prefs";
import { useIsDesktop } from "@/components/files/FileCollection";
import { PinButton } from "@/components/PinButton";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { FoldersRoot } from "./Folders";

type Tab = "timeline" | "albums" | "folders" | "people" | "favorites";
const tabs: { key: Tab; label: MessageKey; icon: typeof Clock }[] = [
  { key: "timeline", label: "photos.timeline", icon: Clock },
  { key: "albums", label: "photos.albums", icon: Images },
  { key: "folders", label: "photos.folders", icon: Folder },
  { key: "people", label: "photos.people", icon: UserRound },
  { key: "favorites", label: "photos.favorites", icon: Heart },
];

function useImmichConnected() {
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
  const { t } = useT();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab | null) ?? "timeline";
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

  const { view } = usePhotoGrid();
  // Phones with "newest at the bottom": the header shrinks to one line so the photos get the screen.
  const compactLayout = useCompactTimeline();
  const [searchOpen, setSearchOpen] = useState(false);
  const compact = compactLayout && tab === "timeline" && !q && !query && !searchOpen;
  const conns = useConnections();
  const paperless = !!conns.data?.find((c) => c.service === "paperless" && c.connected);
  // The info panel where single photos are shown: search, favourites and the day/all timeline.
  const inspector = !!q || tab === "favorites" || (tab === "timeline" && (view === "days" || view === "all"));

  return (
    <PhotoSelectionProvider key={tab + q} inspector={inspector}>
    <PhotoDropZone className="-mx-4 sm:mx-0">
      <div className="px-4 sm:px-0">
        {compact ? (
          <div className="mb-3 flex items-center justify-between gap-2">
            <h1 className="font-display text-[26px] leading-tight font-extrabold tracking-tight">{t("nav.photos")}</h1>
            <div className="flex gap-2">
              <button
                onClick={() => setSearchOpen(true)}
                aria-label={t("photos.search")}
                className="flex size-9 items-center justify-center rounded-xl border border-line bg-surface text-muted hover:text-fg"
              >
                <Search className="size-4" />
              </button>
              <SelectButton />
              <PhotoUploadButton iconOnly />
            </div>
          </div>
        ) : (
        <>
        <div className="mb-4 flex items-end justify-between gap-3 animate-fade-up">
          <div>
            <div className="mb-3 h-1 w-7 rounded-full" style={{ background: serviceColor.immich }} />
            <h1 className="font-display text-[34px] leading-tight font-extrabold tracking-tight md:text-[40px]">{t("nav.photos")}</h1>
          </div>
          <div className="flex gap-2">
            <PhotoPanelButton />
            {tab !== "albums" && tab !== "people" && tab !== "folders" && <SelectButton />}
            <PhotoUploadButton />
          </div>
        </div>
        <label className="mb-3 flex h-12 items-center gap-2.5 rounded-2xl border border-line bg-surface px-4 shadow-card">
          <Sparkles className="size-5 shrink-0 text-[var(--svc-immich)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus={searchOpen}
            placeholder={t("photos.search")}
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-subtle"
            enterKeyHint="search"
          />
          {query && (
            <button onClick={() => setQuery("")} aria-label={t("common.close")}>
              <X className="size-4 text-subtle" />
            </button>
          )}
          {searchOpen && !query && (
            <button onClick={() => setSearchOpen(false)} className="text-[14px] font-semibold text-accent">
              {t("common.cancel")}
            </button>
          )}
        </label>
        </>
        )}
        {!q && (
          <div className="no-scrollbar -mx-4 mb-3 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            {tabs.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => setParams(key === "timeline" ? {} : { tab: key }, { replace: true })}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold transition",
                  tab === key ? "border-transparent bg-fg text-bg" : "border-line bg-surface text-muted hover:text-fg",
                )}
              >
                <Icon className="size-4" />
                {t(label)}
              </button>
            ))}
            {paperless && (
              <Link
                to="/photos/documents"
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-muted transition hover:text-fg"
              >
                <ScanText className="size-4" />
                {t("docPhotos.chip")}
              </Link>
            )}
          </div>
        )}
      </div>
      <WithPhotoPanel>
        {q ? (
          <PagedGrid queryKey={["photos", "search", q]} path={`/photos/search?q=${encodeURIComponent(q)}`} empty={t("photos.noResults")} />
        ) : tab === "timeline" ? (
          <Timeline />
        ) : tab === "albums" ? (
          <Albums />
        ) : tab === "folders" ? (
          <FoldersRoot />
        ) : tab === "people" ? (
          <People />
        ) : (
          <PagedGrid queryKey={["photos", "favorites"]} path="/photos/favorites" empty={t("photos.noFavorites")} />
        )}
      </WithPhotoPanel>
    </PhotoDropZone>
    </PhotoSelectionProvider>
  );
}

/** Picks photos/videos (the photo library on iPhone/iPad) and uploads them to Immich. */
function PhotoUploadButton({ albumId, iconOnly }: { albumId?: string; iconOnly?: boolean }) {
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
        }}
      />
      {iconOnly ? (
        <button
          onClick={() => input.current?.click()}
          aria-label={t("photos.upload")}
          className="flex size-9 items-center justify-center rounded-xl border border-line bg-surface text-muted hover:text-fg"
        >
          <Upload className="size-4" />
        </button>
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

/**
 * Phone + "newest at the bottom": compact header, and the view switch floats at the bottom of
 * the photo frame (like iCloud Photos) – otherwise the fixed header takes half the screen.
 */
function useCompactTimeline() {
  const desktop = useIsDesktop();
  const [newestLast] = usePref(NEWEST_LAST_PREF, false);
  return !desktop && newestLast;
}

function Timeline() {
  const { t } = useT();
  const buckets = useBuckets();
  const prefs = usePrefs();
  const [newestLast, setNewestLast] = usePref(NEWEST_LAST_PREF, false);
  const floating = useCompactTimeline();
  const { view } = usePhotoGrid();

  if (buckets.isLoading || prefs.isLoading) return <GridSkeleton count={24} />;
  if (buckets.isError) return <Notice tone="danger">{errorMessage(t, buckets.error)}</Notice>;
  if (!buckets.data?.length) return <Empty text={t("photos.empty")} />;

  const order = (
    <button
      onClick={() => setNewestLast(!newestLast)}
      title={newestLast ? t("photos.order.newestLast") : t("photos.order.newestFirst")}
      aria-label={newestLast ? t("photos.order.newestLast") : t("photos.order.newestFirst")}
      className="flex h-[42px] shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-muted transition hover:text-fg"
    >
      {newestLast ? <ArrowDownToLine className="size-4" /> : <ArrowUpToLine className="size-4" />}
      <span className="hidden lg:inline">{newestLast ? t("photos.order.newestLast") : t("photos.order.newestFirst")}</span>
    </button>
  );
  const toolbar = (children: React.ReactNode) => (
    <div className="mb-4 flex flex-wrap items-center gap-2 px-4 sm:px-0">
      {/* View switch and order share the first row on phones; the size control wraps below. */}
      <div className="flex w-full gap-2 sm:w-auto">
        {children}
        {order}
      </div>
      {(view === "days" || view === "all") && <GridSizeControl className="ml-auto" />}
    </div>
  );
  // Newest at the bottom: the photos get a scroll frame of their own (header stays put) that opens at the end.
  return <TimelineBody key={String(newestLast)} buckets={buckets.data} reversed={newestLast} toolbar={toolbar} floating={floating} order={order} />;
}

function TimelineBody({
  buckets,
  reversed,
  toolbar,
  floating,
  order,
}: {
  buckets: Bucket[];
  reversed: boolean;
  toolbar: (children: React.ReactNode) => React.ReactNode;
  /** View switch floats at the bottom of the frame (phones). */
  floating: boolean;
  order: React.ReactNode;
}) {
  const { t } = useT();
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
    if (!target && !reversed) window.scrollTo({ top: 0 });
  };

  const segmented = (
    <Segmented<TimelineView>
      className="min-w-0 flex-1 sm:flex-none"
      value={view}
      onChange={(v) => show(v)}
      options={[
        { value: "years", label: t("photos.view.years") },
        { value: "months", label: t("photos.view.months") },
        { value: "days", label: t("photos.view.days") },
        { value: "all", label: t("photos.view.all") },
      ]}
    />
  );
  const switcher = floating ? null : toolbar(segmented);
  // Solid (no blur): a bar over the photos, like the switch at the bottom of iCloud Photos.
  const footer = floating ? (
    <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface p-1.5 shadow-float">
      {segmented}
      {order}
    </div>
  ) : undefined;
  const body = (
    <>
      {view === "years" ? (
        <YearsView buckets={buckets} reversed={reversed} onPick={(y) => show("months", yearId(y))} />
      ) : view === "months" ? (
        <MonthsView buckets={buckets} reversed={reversed} onPick={(b) => show("days", monthId(b))} />
      ) : (
        <GridZoom>
          <VirtualTimeline buckets={buckets} byDay={view === "days"} reversed={reversed} onOpen={open} />
        </GridZoom>
      )}
      <JumpTo target={jump} view={view} />
    </>
  );

  return (
    <div>
      {switcher}
      {reversed ? (
        // A tapped year/month is scrolled to – then the frame must not cling to its end.
        <PhotoFrame key={view} stickBottom={!jump} footer={footer}>
          {body}
        </PhotoFrame>
      ) : (
        body
      )}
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
                title={new Date(b.bucket).toLocaleDateString(locale, { month: "long", timeZone: "UTC" })}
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

function PagedGrid({ queryKey, path, empty }: { queryKey: readonly unknown[]; path: string; empty: string }) {
  const { t } = useT();
  const q = usePaged(queryKey, path);
  const sentinel = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage(), { rootMargin: "800px" });
    io.observe(el);
    return () => io.disconnect();
  }, [q]);

  if (q.isLoading) return <GridSkeleton count={24} />;
  if (q.isError) return <Notice tone="danger">{errorMessage(t, q.error)}</Notice>;
  if (!items.length) return <Empty text={empty} />;
  return (
    <>
      <div className="mb-3 flex justify-end px-4 sm:px-0">
        <GridSizeControl />
      </div>
      <GridZoom>
        <PhotoGrid assets={items} onOpen={setViewer} />
      </GridZoom>
      <div ref={sentinel} className="h-8" />
      {q.isFetchingNextPage && <Spinner className="mx-auto" />}
      {viewer !== null && <PhotoViewer assets={items} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="px-4 sm:px-0">
      <Card className="px-6 py-14 text-center text-[14.5px] text-muted">{text}</Card>
    </div>
  );
}

// ---- Albums -----------------------------------------------------------------------------

function Albums() {
  const { t, locale } = useT();
  const albums = useAlbums();
  if (albums.isLoading) return <Spinner className="mx-4" />;
  if (albums.isError) return <Notice tone="danger">{errorMessage(t, albums.error)}</Notice>;
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 sm:px-0 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 min-[1900px]:grid-cols-8">
      <NewAlbumTile />
      {(albums.data ?? []).map((a) => (
        <Link key={a.id} to={`/photos/albums/${a.id}`} className="group min-w-0">
          <div className="aspect-square overflow-hidden rounded-2xl bg-surface-2 shadow-card">
            {a.cover && <img src={thumb(a.cover)} alt="" loading="lazy" className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" />}
          </div>
          <div className="mt-2 truncate text-[14px] font-semibold">{a.name}</div>
          <div className="truncate text-[12px] text-subtle">
            {t("photos.items", { n: formatNumber(a.count, locale) })}
            {a.end && ` · ${new Date(a.end).toLocaleDateString(locale, { month: "short", year: "numeric" })}`}
          </div>
        </Link>
      ))}
    </div>
  );
}

export function AlbumPage() {
  const { t, locale } = useT();
  const id = useParams().id!;
  const album = useAlbum(id);
  const [viewer, setViewer] = useState<number | null>(null);
  const { isLoading, connected } = useImmichConnected();
  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;
  return (
    <PhotoSelectionProvider albumId={id} inspector>
    <PhotoDropZone className="-mx-4 sm:mx-0" albumId={id}>
      <div className="px-4 sm:px-0">
        <div className="flex items-center justify-between gap-2">
          <BackTo to="/photos?tab=albums" label={t("photos.albums")} />
          <div className="flex gap-2">
            <PhotoPanelButton />
            <SelectButton />
            <PhotoUploadButton albumId={id} />
            {album.data && <AlbumMenu id={id} name={album.data.name} />}
          </div>
        </div>
        <div className="mt-2 mb-1 flex items-center gap-2">
          <h1 className="font-display text-[30px] leading-tight font-extrabold tracking-tight md:text-[38px]">{album.data?.name ?? " "}</h1>
          {album.data && <PinButton spec={{ kind: "album", target: id, label: album.data.name }} />}
        </div>
        <p className="mb-5 text-[14px] text-muted">{album.data ? t("photos.items", { n: formatNumber(album.data.count, locale) }) : t("common.loading")}</p>
        {album.data?.description && <p className="mb-5 text-[14.5px] text-muted">{album.data.description}</p>}
      </div>
      {album.isError ? (
        <Notice tone="danger">{errorMessage(t, album.error)}</Notice>
      ) : album.data ? (
        <>
          <div className="mb-3 flex justify-end px-4 sm:px-0">
            <GridSizeControl />
          </div>
          <WithPhotoPanel>
            <GridZoom>
              <PhotoGrid assets={album.data.assets} onOpen={setViewer} />
            </GridZoom>
          </WithPhotoPanel>
        </>
      ) : (
        <GridSkeleton />
      )}
      {viewer !== null && album.data && <PhotoViewer assets={album.data.assets} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </PhotoDropZone>
    </PhotoSelectionProvider>
  );
}

function NewAlbumTile() {
  const { t } = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => api<{ id: string }>("/photos/albums", { body: { name: name.trim() } }),
    onSuccess: (a) => {
      void qc.invalidateQueries({ queryKey: ["photos", "albums"] });
      navigate(`/photos/albums/${a.id}`);
    },
  });
  return (
    <>
      <button onClick={() => setOpen(true)} className="group min-w-0 text-left">
        <div className="flex aspect-square items-center justify-center rounded-2xl border-2 border-dashed border-line-strong text-subtle transition group-hover:border-accent group-hover:text-accent">
          <Plus className="size-9" />
        </div>
        <div className="mt-2 truncate text-[14px] font-semibold">{t("photos.newAlbum")}</div>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("photos.newAlbum")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("photos.newAlbumName")} autoFocus />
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
function AlbumMenu({ id, name }: { id: string; name: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"menu" | "rename" | "share" | "delete" | null>(null);
  const [value, setValue] = useState(name);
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
      <button onClick={() => setDialog("menu")} className="rounded-xl border border-line bg-surface p-2 text-muted hover:text-fg" aria-label={t("files.actions")}>
        <MoreHorizontal className="size-4" />
      </button>
      <Modal open={dialog === "menu"} onClose={() => setDialog(null)} title={name}>
        <div className="overflow-hidden rounded-2xl border border-line">
          <button className={row} onClick={() => (setValue(name), setDialog("rename"))}>
            <PencilLine className="text-muted" />
            {t("files.rename")}
          </button>
          <button className={cn(row, "border-t border-line")} onClick={() => setDialog("share")}>
            <Link2 className="text-muted" />
            {t("share.link")}
          </button>
          <button className={cn(row, "border-t border-line text-danger")} onClick={() => setDialog("delete")}>
            <Trash2 />
            {t("photos.deleteAlbum")}
          </button>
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

// ---- People -----------------------------------------------------------------------------

function People() {
  const { t } = useT();
  const people = usePeople();
  if (people.isLoading) return <Spinner className="mx-4" />;
  if (people.isError) return <Notice tone="danger">{errorMessage(t, people.error)}</Notice>;
  const named = people.data?.filter((p) => p.name) ?? [];
  const unnamed = people.data?.filter((p) => !p.name) ?? [];
  if (!people.data?.length) return <Empty text={t("photos.noPeople")} />;
  const list = [...named, ...unnamed];
  return (
    <div className="grid grid-cols-3 gap-x-3 gap-y-5 px-4 sm:grid-cols-5 sm:px-0 lg:grid-cols-7 xl:grid-cols-8 2xl:grid-cols-10 min-[1900px]:grid-cols-12">
      {list.map((p) => (
        <Link key={p.id} to={`/photos/people/${p.id}`} className="group flex min-w-0 flex-col items-center text-center">
          <div className="aspect-square w-full max-w-[120px] overflow-hidden rounded-full bg-surface-2 shadow-card ring-2 ring-transparent transition group-hover:ring-[var(--svc-immich)]">
            <img src={personThumb(p.id)} alt="" loading="lazy" className="size-full object-cover" />
          </div>
          <div className="mt-2 w-full truncate text-[13.5px] font-semibold">{p.name || t("photos.unnamed")}</div>
        </Link>
      ))}
    </div>
  );
}

export function PersonPage() {
  const { t } = useT();
  const id = useParams().id!;
  const people = usePeople();
  const name = people.data?.find((p) => p.id === id)?.name;
  const { isLoading, connected } = useImmichConnected();
  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;
  return (
    <PhotoSelectionProvider inspector>
    <div className="-mx-4 sm:mx-0">
      <div className="px-4 sm:px-0">
        <div className="flex items-center justify-between">
          <BackTo to="/photos?tab=people" label={t("photos.people")} />
          <div className="flex gap-2">
            <PhotoPanelButton />
            <SelectButton />
          </div>
        </div>
        <div className="mt-3 mb-5 flex items-center gap-4">
          <img src={personThumb(id)} alt="" className="size-16 rounded-full object-cover shadow-card" />
          <h1 className="font-display text-[28px] leading-tight font-extrabold tracking-tight md:text-[36px]">{name || t("photos.unnamed")}</h1>
          <PinButton spec={{ kind: "person", target: id, label: name || t("photos.unnamed") }} />
        </div>
      </div>
      <WithPhotoPanel>
        <PagedGrid queryKey={["photos", "person", id]} path={`/photos/people/${id}/assets`} empty={t("photos.empty")} />
      </WithPhotoPanel>
    </div>
    </PhotoSelectionProvider>
  );
}

function BackTo({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  return (
    <button onClick={() => (window.history.length > 1 ? navigate(-1) : navigate(to))} className="-ml-1 flex items-center gap-0.5 text-[15px] font-semibold text-accent">
      <ChevronLeft className="size-5" />
      {label}
    </button>
  );
}

