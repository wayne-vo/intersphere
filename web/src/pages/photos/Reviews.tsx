import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookImage, Images, Play } from "lucide-react";
import { ApiError, api } from "@/lib/api";
import { unlockSound } from "@/lib/film/sound";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { listText, tripDates, tripTitle, tripTowns, useReviewPhotos, useReviews, type ReviewKind } from "@/lib/photoReviews";
import { personThumb, useAllPeople, useIsMine, type Asset } from "@/lib/photos";
import { useIsDesktop } from "@/components/files/FileCollection";
import { AlbumFolderField } from "@/components/photos/FolderPicker";
import { PhotoFrame } from "@/components/photos/Frame";
import { BarButton, BarPanelButton, BarSelectButton, PhotoDock, PhotoTopBar, TextTabs } from "@/components/photos/PhoneChrome";
import { GridSkeleton, GridZoom, PhotoGrid } from "@/components/photos/PhotoGrid";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { PersonCard, TripCard, personYears } from "@/components/photos/ReviewCards";
import { PhotoSelectionProvider, WithPhotoPanel } from "@/components/photos/Selection";
import { Slideshow, enterFullscreen } from "@/components/photos/Slideshow";
import { Button, Input, Modal, Notice, Spinner } from "@/components/ui";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { Empty, useBack, useImmichConnected } from "./PhotosPage";

const FilmPlayer = lazy(() => import("@/components/film/FilmPlayer").then((m) => ({ default: m.FilmPlayer })));

const cards = "grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 sm:px-0 lg:grid-cols-4 xl:grid-cols-5 min-[1900px]:grid-cols-7";

/** "Rückblicke": the trips and people found in the photos. */
export function ReviewsPage() {
  const { t } = useT();
  const { isLoading, connected } = useImmichConnected();
  const back = useBack("/photos");
  const res = useReviews(connected);
  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;
  const { trips = [], people = [], pending } = res.data ?? {};
  return (
    <div className="-mx-4 sm:mx-0">
      <PhotoTopBar back={{ label: t("nav.photos"), onClick: back }} title={t("reviews.title")} />
      <PhotoFrame footer={<PhotoDock />}>
        {res.isLoading ? (
          <Spinner className="mx-4" />
        ) : res.isError ? (
          <Notice tone="danger">{errorMessage(t, res.error)}</Notice>
        ) : pending ? (
          <Waiting />
        ) : !trips.length && !people.length ? (
          <Empty text={t("reviews.empty")} />
        ) : (
          <div className="space-y-8 pt-1">
            {trips.length > 0 && (
              <Group title={t("reviews.trips")}>
                {trips.map((trip) => (
                  <TripCard key={trip.id} trip={trip} />
                ))}
              </Group>
            )}
            {people.length > 0 && (
              <Group title={t("reviews.people")}>
                {people.map((p) => (
                  <PersonCard key={p.id} person={p} />
                ))}
              </Group>
            )}
          </div>
        )}
      </PhotoFrame>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 px-4 font-display text-[18px] font-extrabold tracking-tight sm:px-0">{title}</h2>
      <div className={cards}>{children}</div>
    </section>
  );
}

function Waiting() {
  const { t } = useT();
  return (
    <div className="flex items-center gap-3 px-4 py-6 text-[14.5px] text-muted sm:px-0">
      <Spinner className="shrink-0" />
      {t("reviews.pending")}
    </div>
  );
}

/** One trip or one person: the highlights or every photo, as a slideshow or saved as an album. */
export function ReviewPage({ kind }: { kind: ReviewKind }) {
  const id = useParams().id!;
  return <Review key={kind + id} kind={kind} id={id} />;
}

function Review({ kind, id }: { kind: ReviewKind; id: string }) {
  const { t, locale } = useT();
  const desktop = useIsDesktop();
  const { isLoading, connected } = useImmichConnected();
  const back = useBack("/photos/reviews");
  const res = useReviewPhotos(kind, id, connected);
  const people = useAllPeople(undefined, connected && kind === "people");
  const [view, setView] = useState<"best" | "all">("best");
  const [viewer, setViewer] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  // In the address, so that the play button on a card leads straight into the film.
  const [params, setParams] = useSearchParams();
  const film = params.has("film");
  const showFilm = (on: boolean) => setParams(on ? { film: "1" } : {}, { replace: true });
  // A review is a story: oldest photo first, whatever order the timeline has.
  const { best, all, pool } = useMemo(() => {
    const all = [...(res.data?.assets ?? [])].reverse();
    const ids = new Set(res.data?.highlights);
    const inFilm = new Set(res.data?.film);
    return { best: all.filter((a) => ids.has(a.id)), all, pool: all.filter((a) => inFilm.has(a.id)) };
  }, [res.data]);
  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;

  const assets = view === "best" ? best : all;
  const trip = res.data?.trip;
  const person = people.data?.find((p) => p.id === id);
  const years = all.length ? personYears({ from: Number(all[0].createdAt.slice(0, 4)), to: Number(all[all.length - 1].createdAt.slice(0, 4)) }, t) : "";
  const name = kind === "people" ? (person?.name ?? "") : trip ? tripTitle(trip, locale) || t("reviews.trip") : "";
  const when = trip ? tripDates(trip, locale) : years;
  const subtitle = [when, trip && tripTowns(trip, locale)].filter(Boolean).join(" · ");
  const missing = res.error instanceof ApiError && res.error.code === "not_found";
  return (
    <PhotoSelectionProvider inspector={desktop}>
      <div className="-mx-4 sm:mx-0">
        <PhotoTopBar
          back={{ label: t("reviews.title"), onClick: back }}
          title={
            <span className="flex min-w-0 items-center gap-2.5 md:gap-3.5">
              {kind === "people" && <img src={personThumb(id)} alt="" className="size-8 shrink-0 rounded-full object-cover md:size-12 md:shadow-card" />}
              <span className="truncate">{name || " "}</span>
            </span>
          }
          subtitle={subtitle || (res.isError ? " " : t("common.loading"))}
          actions={
            <>
              {desktop && <BarPanelButton />}
              <BarSelectButton />
              {all.length > 0 && (
                <BarButton label={t("reviews.save")} onClick={() => setSaving(true)}>
                  <BookImage />
                </BarButton>
              )}
            </>
          }
          below={
            all.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <TextTabs<"best" | "all">
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "best", label: t("reviews.highlights") },
                    { value: "all", label: t("reviews.all", { n: formatNumber(all.length, locale) }) },
                  ]}
                />
                <div className="flex shrink-0 items-center gap-2">
                  {assets.length > 1 && (
                    <button
                      onClick={() => (enterFullscreen(), setPlaying(true))}
                      aria-label={t("slideshow.title")}
                      title={t("slideshow.title")}
                      className="flex size-8 items-center justify-center rounded-full bg-surface-2 text-muted transition hover:text-fg active:scale-95"
                    >
                      <Images className="size-4" />
                    </button>
                  )}
                  {pool.length > 1 && (
                    <button
                      onClick={() => (unlockSound(), enterFullscreen(), showFilm(true))}
                      aria-label={t("film.play")}
                      className="bg-accent-gradient flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-semibold text-accent-fg transition hover:brightness-110 active:scale-95"
                    >
                      <Play className="size-3.5 fill-current" />
                      {t("film.title")}
                    </button>
                  )}
                </div>
              </div>
            )
          }
        />
        <WithPhotoPanel>
          <PhotoFrame key={view} footer={<PhotoDock />}>
            {trip && trip.people.length > 0 && <With people={trip.people} />}
            {res.isLoading ? (
              <GridSkeleton count={24} />
            ) : missing ? (
              <Empty text={t("reviews.gone")} />
            ) : res.isError ? (
              <Notice tone="danger">{errorMessage(t, res.error)}</Notice>
            ) : res.data?.pending ? (
              <Waiting />
            ) : assets.length ? (
              <GridZoom>
                <PhotoGrid assets={assets} onOpen={setViewer} />
              </GridZoom>
            ) : (
              <Empty text={t("photos.empty")} />
            )}
          </PhotoFrame>
        </WithPhotoPanel>
      </div>
      {viewer !== null && <PhotoViewer assets={assets} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
      {playing && <Slideshow assets={assets} start={0} onClose={() => setPlaying(false)} />}
      {film && pool.length > 0 && (kind === "trips" || people.data) && (
        <Suspense>
          <FilmPlayer id={`${kind}/${id}`} pool={pool} title={name} subtitle={when} onClose={() => showFilm(false)} />
        </Suspense>
      )}
      {saving && <SaveDialog assets={assets} name={trip ? [name, new Date(trip.start).getUTCFullYear()].join(" ") : name} onClose={() => setSaving(false)} />}
    </PhotoSelectionProvider>
  );
}

/** "Mit Marlies und Tim": who is on the photos of a trip, each with their own review. */
function With({ people }: { people: { id: string; name: string }[] }) {
  const { t, locale } = useT();
  return (
    <div className="mb-3 flex items-center gap-2 px-4 text-[14px] text-muted sm:px-0">
      <span className="flex shrink-0 -space-x-2">
        {people.map((p) => (
          <Link key={p.id} to={`/photos/people/${p.id}`} aria-label={p.name} title={p.name}>
            <img src={personThumb(p.id)} alt="" className="size-8 rounded-full border-2 border-surface object-cover" />
          </Link>
        ))}
      </span>
      <span className="truncate">
        {t("reviews.with", {
          names: listText(
            people.map((p) => p.name),
            locale,
          ),
        })}
      </span>
    </div>
  );
}

/** The server takes this many photos at once. */
const BATCH = 5000;

/** Saves the photos on screen (highlights or all) as an album in Immich. */
function SaveDialog({ assets, name, onClose }: { assets: Asset[]; name: string; onClose: () => void }) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isMine = useIsMine();
  const ids = assets.filter((a) => isMine(a.owner)).map((a) => a.id);
  const [value, setValue] = useState(name);
  const [folder, setFolder] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const album = await api<{ id: string }>("/photos/albums", { body: { name: value.trim(), folderId: folder, assetIds: ids.slice(0, BATCH) } });
      for (let i = BATCH; i < ids.length; i += BATCH) await api(`/photos/albums/${album.id}/assets`, { method: "PUT", body: { ids: ids.slice(i, i + BATCH) } });
      return album;
    },
    onSuccess: (album) => {
      void qc.invalidateQueries({ queryKey: ["photos"] });
      navigate(`/photos/albums/${album.id}`);
    },
  });
  return (
    <Modal open onClose={onClose} title={t("reviews.save")}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) save.mutate();
        }}
      >
        <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("photos.newAlbumName")} />
        <AlbumFolderField value={folder} onChange={setFolder} />
        <p className="text-[13px] text-subtle">{t("reviews.saveHint", { n: formatNumber(ids.length, locale) })}</p>
        {save.error && <Notice tone="danger">{errorMessage(t, save.error)}</Notice>}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={save.isPending} disabled={!value.trim() || !ids.length}>
          {t("photos.create")}
        </Button>
      </form>
    </Modal>
  );
}
