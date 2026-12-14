import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Clock, Heart, Images, Sparkles, Upload, UserRound, X } from "lucide-react";
import { useUploads } from "@/components/files/Uploads";
import { useConnections } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT, type MessageKey } from "@/lib/i18n";
import { bucketKey, personThumb, placeholderUrl, thumb, useAlbum, useAlbums, useBucket, useBuckets, usePaged, usePeople, type Asset } from "@/lib/photos";
import { setPhotoGrid, usePhotoGrid, type TimelineView } from "@/lib/photoGrid";
import { serviceColor } from "@/components/ServiceIcon";
import { Button, Card, Notice, Segmented, Spinner, cn } from "@/components/ui";
import { GridSizeControl, GridSkeleton, GridZoom, PhotoGrid } from "@/components/photos/PhotoGrid";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { PinButton } from "@/components/PinButton";
import { ComingSoonPage } from "@/pages/ComingSoon";

type Tab = "timeline" | "albums" | "people" | "favorites";
const tabs: { key: Tab; label: MessageKey; icon: typeof Clock }[] = [
  { key: "timeline", label: "photos.timeline", icon: Clock },
  { key: "albums", label: "photos.albums", icon: Images },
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

  return (
    <PhotoDropZone className="-mx-4 sm:mx-0">
      <div className="px-4 sm:px-0">
        <div className="mb-4 flex items-end justify-between gap-3 animate-fade-up">
          <div>
            <div className="mb-3 h-1 w-7 rounded-full" style={{ background: serviceColor.immich }} />
            <h1 className="font-display text-[34px] leading-tight font-extrabold tracking-tight md:text-[40px]">{t("nav.photos")}</h1>
          </div>
          <PhotoUploadButton />
        </div>
        <label className="mb-3 flex h-12 items-center gap-2.5 rounded-2xl border border-line bg-surface px-4 shadow-card">
          <Sparkles className="size-5 shrink-0 text-[var(--svc-immich)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("photos.search")}
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-subtle"
            enterKeyHint="search"
          />
          {query && (
            <button onClick={() => setQuery("")} aria-label={t("common.close")}>
              <X className="size-4 text-subtle" />
            </button>
          )}
        </label>
        {!q && (
          <div className="no-scrollbar -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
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
          </div>
        )}
      </div>
      {q ? (
        <PagedGrid queryKey={["photos", "search", q]} path={`/photos/search?q=${encodeURIComponent(q)}`} empty={t("photos.noResults")} />
      ) : tab === "timeline" ? (
        <Timeline />
      ) : tab === "albums" ? (
        <Albums />
      ) : tab === "people" ? (
        <People />
      ) : (
        <PagedGrid queryKey={["photos", "favorites"]} path="/photos/favorites" empty={t("photos.noFavorites")} />
      )}
    </PhotoDropZone>
  );
}

/** Picks photos/videos (the photo library on iPhone/iPad) and uploads them to Immich. */
function PhotoUploadButton({ albumId }: { albumId?: string }) {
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
      <Button size="sm" icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>
        {t("photos.upload")}
      </Button>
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
const monthId = (bucket: string) => `m-${bucket.slice(0, 7)}`;
const yearId = (year: string) => `y-${year}`;

/** Becomes true once the element is near the viewport (and stays true). */
function useNearViewport<T extends HTMLElement>(initial = false, margin = "800px") {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setNear(true), { rootMargin: `${margin} 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, [near, margin]);
  return [ref, near] as const;
}

function Timeline() {
  const { t } = useT();
  const buckets = useBuckets();
  const qc = useQueryClient();
  const { view } = usePhotoGrid();
  const [viewer, setViewer] = useState<{ list: Asset[]; index: number } | null>(null);
  const [jump, setJump] = useState<string | null>(null);

  // After switching views (year → months, month → days) scroll to what was tapped.
  useEffect(() => {
    if (!jump) return;
    const go = () => document.getElementById(jump)?.scrollIntoView({ block: "start" });
    const h1 = window.setTimeout(go, 30);
    // Months above load and change height: scroll once more.
    const h2 = window.setTimeout(go, 700);
    return () => (window.clearTimeout(h1), window.clearTimeout(h2));
  }, [jump, view]);

  if (buckets.isLoading) return <GridSkeleton count={24} />;
  if (buckets.isError) return <Notice tone="danger">{errorMessage(t, buckets.error)}</Notice>;
  if (!buckets.data?.length) return <Empty text={t("photos.empty")} />;

  /** Swipe across all months that are already loaded. */
  const open = (bucket: string, index: number) => {
    const all: Asset[] = [];
    let offset = 0;
    for (const b of buckets.data!) {
      const list = qc.getQueryData<Asset[]>(bucketKey(b.bucket)) ?? [];
      if (b.bucket === bucket) offset = all.length;
      all.push(...list);
    }
    setViewer({ list: all, index: offset + index });
  };
  const show = (v: TimelineView, target: string | null = null) => {
    setPhotoGrid({ view: v });
    setJump(target);
    if (!target) window.scrollTo({ top: 0 });
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2 px-4 sm:px-0">
        <Segmented<TimelineView>
          className="flex-1 sm:flex-none"
          value={view}
          onChange={(v) => show(v)}
          options={[
            { value: "years", label: t("photos.view.years") },
            { value: "months", label: t("photos.view.months") },
            { value: "days", label: t("photos.view.days") },
            { value: "all", label: t("photos.view.all") },
          ]}
        />
        {(view === "days" || view === "all") && <GridSizeControl className="ml-auto" />}
      </div>
      {view === "years" ? (
        <YearsView buckets={buckets.data} onPick={(y) => show("months", yearId(y))} />
      ) : view === "months" ? (
        <MonthsView buckets={buckets.data} onPick={(b) => show("days", monthId(b))} />
      ) : (
        <GridZoom className="space-y-6">
          {buckets.data.map((b, i) => (
            <Month key={b.bucket} bucket={b.bucket} count={b.count} byDay={view === "days"} first={i < 2} eager={i === 0} onOpen={(i) => open(b.bucket, i)} />
          ))}
        </GridZoom>
      )}
      {viewer && <PhotoViewer assets={viewer.list} index={viewer.index} onIndex={(index) => setViewer({ ...viewer, index })} onClose={() => setViewer(null)} />}
    </div>
  );
}

/** Assets grouped by calendar day (createdAt is local wall time expressed in UTC, like Immich). */
function groupByDay(assets: Asset[]) {
  const groups: { day: string; start: number; items: Asset[] }[] = [];
  assets.forEach((a, i) => {
    const day = a.createdAt.slice(0, 10);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(a);
    else groups.push({ day, start: i, items: [a] });
  });
  return groups;
}

function Month({
  bucket,
  count,
  onOpen,
  first,
  eager,
  byDay,
}: {
  bucket: string;
  count: number;
  onOpen: (i: number) => void;
  first: boolean;
  eager: boolean;
  byDay: boolean;
}) {
  const { t, locale } = useT();
  // The newest months load straight away instead of waiting for the observer.
  const [ref, visible] = useNearViewport<HTMLElement>(first, "1200px");
  const q = useBucket(bucket, visible);
  const label = new Date(bucket).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const days = useMemo(() => (byDay && q.data ? groupByDay(q.data) : null), [byDay, q.data]);

  return (
    <section ref={ref} id={monthId(bucket)} className="scroll-mt-2">
      <div className="sticky top-0 z-10 -mb-px flex items-baseline justify-between bg-gradient-to-b from-bg via-bg/90 to-transparent px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:px-1">
        <h2 className="font-display text-[19px] font-bold tracking-tight">{label}</h2>
        <span className="text-[12.5px] text-subtle">{t("photos.items", { n: formatNumber(count, locale) })}</span>
      </div>
      {!q.data ? (
        <GridSkeleton count={Math.min(count, 24)} />
      ) : days ? (
        <div className="space-y-4">
          {days.map((d, gi) => (
            <div key={d.day}>
              <div className="flex items-baseline justify-between px-4 pb-1.5 sm:px-1">
                <h3 className="text-[13.5px] font-semibold text-muted">
                  {new Date(d.day + "T12:00:00Z").toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}
                </h3>
                <span className="text-[12px] text-subtle">{formatNumber(d.items.length, locale)}</span>
              </div>
              <PhotoGrid assets={d.items} onOpen={(i) => onOpen(d.start + i)} eager={eager && gi === 0 ? 30 : 0} />
            </div>
          ))}
        </div>
      ) : (
        <PhotoGrid assets={q.data} onOpen={onOpen} eager={eager ? 30 : 0} />
      )}
    </section>
  );
}

function YearsView({ buckets, onPick }: { buckets: Bucket[]; onPick: (year: string) => void }) {
  const years = useMemo(() => {
    const m = new Map<string, { year: string; count: number; latest: string; months: number }>();
    for (const b of buckets) {
      const y = b.bucket.slice(0, 4);
      const cur = m.get(y);
      if (cur) (cur.count += b.count), cur.months++;
      else m.set(y, { year: y, count: b.count, latest: b.bucket, months: 1 });
    }
    return [...m.values()];
  }, [buckets]);
  return (
    <div className="grid grid-cols-1 gap-3 px-4 sm:grid-cols-2 sm:px-0 lg:grid-cols-3 2xl:grid-cols-4">
      {years.map((y, i) => (
        <CoverCard key={y.year} bucket={y.latest} eager={i < 3} big title={y.year} subtitle={y.count} onClick={() => onPick(y.year)} />
      ))}
    </div>
  );
}

function MonthsView({ buckets, onPick }: { buckets: Bucket[]; onPick: (bucket: string) => void }) {
  const { locale } = useT();
  const byYear = useMemo(() => {
    const out: { year: string; months: Bucket[] }[] = [];
    for (const b of buckets) {
      const y = b.bucket.slice(0, 4);
      const last = out[out.length - 1];
      if (last?.year === y) last.months.push(b);
      else out.push({ year: y, months: [b] });
    }
    return out;
  }, [buckets]);
  return (
    <div className="space-y-7">
      {byYear.map((y, yi) => (
        <section key={y.year} id={yearId(y.year)} className="scroll-mt-2">
          <h2 className="mb-3 px-4 font-display text-[24px] font-extrabold tracking-tight sm:px-1">{y.year}</h2>
          <div className="grid grid-cols-2 gap-2.5 px-4 sm:grid-cols-3 sm:px-0 lg:grid-cols-4 2xl:grid-cols-6">
            {y.months.map((b, i) => (
              <CoverCard
                key={b.bucket}
                bucket={b.bucket}
                eager={yi === 0 && i < 8}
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
  if (!albums.data?.length) return <Empty text={t("photos.noAlbums")} />;
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 sm:px-0 lg:grid-cols-4 xl:grid-cols-5">
      {albums.data.map((a) => (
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
    <PhotoDropZone className="-mx-4 sm:mx-0" albumId={id}>
      <div className="px-4 sm:px-0">
        <div className="flex items-center justify-between">
          <BackTo to="/photos?tab=albums" label={t("photos.albums")} />
          <PhotoUploadButton albumId={id} />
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
          <GridZoom>
            <PhotoGrid assets={album.data.assets} onOpen={setViewer} />
          </GridZoom>
        </>
      ) : (
        <GridSkeleton />
      )}
      {viewer !== null && album.data && <PhotoViewer assets={album.data.assets} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </PhotoDropZone>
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
    <div className="grid grid-cols-3 gap-x-3 gap-y-5 px-4 sm:grid-cols-5 sm:px-0 lg:grid-cols-7 xl:grid-cols-8">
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
    <div className="-mx-4 sm:mx-0">
      <div className="px-4 sm:px-0">
        <BackTo to="/photos?tab=people" label={t("photos.people")} />
        <div className="mt-3 mb-5 flex items-center gap-4">
          <img src={personThumb(id)} alt="" className="size-16 rounded-full object-cover shadow-card" />
          <h1 className="font-display text-[28px] leading-tight font-extrabold tracking-tight md:text-[36px]">{name || t("photos.unnamed")}</h1>
          <PinButton spec={{ kind: "person", target: id, label: name || t("photos.unnamed") }} />
        </div>
      </div>
      <PagedGrid queryKey={["photos", "person", id]} path={`/photos/people/${id}/assets`} empty={t("photos.empty")} />
    </div>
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

