import { useMemo, useState, useSyncExternalStore } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookImage, ChevronRight, Folder, FolderInput, LayoutGrid, List, MoreHorizontal, PencilLine, Plus, Trash2 } from "lucide-react";
import { api, useConnections } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { foldersKey, placeholderUrl, thumb, useFolder, useFolderAssets, useRootFolders, type FolderAlbum, type PhotoFolder } from "@/lib/photos";
import { Button, Card, Modal, Notice, Segmented, Spinner, cn } from "@/components/ui";
import { GridSkeleton, GridZoom, PhotoGrid } from "@/components/photos/PhotoGrid";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { PhotoSelectionProvider, WithPhotoPanel } from "@/components/photos/Selection";
import { FolderList, FolderNameForm } from "@/components/photos/FolderPicker";
import { PinButton } from "@/components/PinButton";
import { dash, MobileSortHead, TableCells, TableHead, useTableColumns, type Column } from "@/components/DataTable";
import { useIsDesktop } from "@/components/files/FileCollection";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { PhotoFrame } from "@/components/photos/Frame";
import { BarButton, BarPanelButton, BarSelectButton, PhotoDock, PhotoTopBar, ROUND_PIN } from "@/components/photos/PhoneChrome";
import { usePref } from "@/lib/prefs";
import { NEWEST_LAST_PREF, NewAlbumTile, PhotoOptionsSheet } from "./PhotosPage";

/**
 * Photo folders. Immich has none, so the user's Immich tags are shown as a folder tree
 * ("Urlaub/2019/Rom") and new folders are written back as tags. A folder reads like a
 * directory: its sub-folders, then the albums lying in it (the folder whose tag their photos
 * carry – the same rule as in Immerse), then its photos that are in none of those albums
 * (or, switched over, every photo of the folder and its sub-folders).
 */

const gridCols = "grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 sm:px-0 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 min-[1900px]:grid-cols-8";

function FolderTile({ f }: { f: PhotoFolder }) {
  const { t, locale } = useT();
  const blur = placeholderUrl(f.thumbhash);
  const parts = [f.folders ? t("photos.folderCount", { n: formatNumber(f.folders, locale) }) : null, t("photos.items", { n: formatNumber(f.count, locale) })].filter(Boolean);
  return (
    <Link to={`/photos/folders/${f.id}`} className="group min-w-0">
      <div
        className="relative aspect-square overflow-hidden rounded-2xl bg-surface-2 bg-cover bg-center shadow-card"
        style={blur ? { backgroundImage: `url(${blur})` } : undefined}
      >
        {f.cover ? (
          <img src={thumb(f.cover)} alt="" loading="lazy" className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex size-full items-center justify-center text-subtle">
            <Folder className="size-12" strokeWidth={1.5} />
          </div>
        )}
        {f.folders > 0 && (
          <span className="absolute top-2 left-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11.5px] font-semibold text-white backdrop-blur">
            <Folder className="size-3.5" />
            {formatNumber(f.folders, locale)}
          </span>
        )}
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-[14px] font-semibold">
        <Folder className="size-4 shrink-0 text-[var(--svc-immich)]" />
        <span className="truncate">{f.name}</span>
      </div>
      <div className="truncate text-[12px] text-subtle">{parts.join(" · ")}</div>
    </Link>
  );
}

/** An album lying in the folder: opens like a sub-folder, marked as an album. */
function AlbumTile({ a }: { a: FolderAlbum }) {
  const { t, locale } = useT();
  return (
    <Link to={`/photos/albums/${a.id}`} className="group min-w-0">
      <div className="relative aspect-square overflow-hidden rounded-2xl bg-surface-2 shadow-card">
        {a.cover ? (
          <img src={thumb(a.cover)} alt="" loading="lazy" className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex size-full items-center justify-center text-subtle">
            <BookImage className="size-12" strokeWidth={1.5} />
          </div>
        )}
        <span className="absolute top-2 left-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11.5px] font-semibold text-white backdrop-blur">
          <BookImage className="size-3.5" />
          {t("photos.album")}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-[14px] font-semibold">
        <BookImage className="size-4 shrink-0 text-[var(--svc-immich)]" />
        <span className="truncate">{a.name}</span>
      </div>
      <div className="truncate text-[12px] text-subtle">
        {t("photos.items", { n: formatNumber(a.count, locale) })}
        {a.end && ` · ${new Date(a.end).toLocaleDateString(locale, { month: "short", year: "numeric" })}`}
      </div>
    </Link>
  );
}

/** The albums of a folder as rows (list view). */
function AlbumRows({ albums, folderId }: { albums: FolderAlbum[]; folderId: string }) {
  const { t, locale } = useT();
  return (
    <div className="px-4 sm:px-0">
      <Card className="overflow-hidden p-0">
        <ul>
          {albums.map((a) => (
            <li key={a.id} className="border-b border-line last:border-b-0">
              <Link to={`/photos/albums/${a.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2 md:px-3">
                <span className="relative size-12 shrink-0 overflow-hidden rounded-xl bg-surface-2 md:size-9 md:rounded-lg">
                  {a.cover && <img src={thumb(a.cover)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />}
                  <span className="absolute right-0.5 bottom-0.5 flex size-4 items-center justify-center rounded-[5px] bg-black/55 text-white">
                    <BookImage className="size-2.5" strokeWidth={2.5} />
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold md:text-[14px] md:font-medium">{a.name}</span>
                  <span className="block truncate text-[12.5px] text-subtle">{t("photos.items", { n: formatNumber(a.count, locale) })}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-subtle" />
              </Link>
            </li>
          ))}
        </ul>
        <div className="border-t border-line">
          <NewAlbumTile folderId={folderId} row />
        </div>
      </Card>
    </div>
  );
}

function NewFolderTile({ parentId, row = false }: { parentId: string | null; row?: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const create = useMutation({
    mutationFn: (name: string) => api("/photos/folders", { body: { name, parentId } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: foldersKey });
      setOpen(false);
    },
  });
  return (
    <>
      {row ? (
        <button
          onClick={() => (create.reset(), setOpen(true))}
          className="flex h-12 w-full items-center gap-3 px-4 text-left text-[14px] font-semibold text-accent transition hover:bg-surface-2 md:px-3"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border-2 border-dashed border-line-strong">
            <Plus className="size-4" />
          </span>
          {parentId ? t("photos.newSubfolder") : t("photos.newFolder")}
        </button>
      ) : (
        <button onClick={() => (create.reset(), setOpen(true))} className="group min-w-0 self-start text-left">
          <div className="flex aspect-square items-center justify-center rounded-2xl border-2 border-dashed border-line-strong text-subtle transition group-hover:border-accent group-hover:text-accent">
            <Plus className="size-9" />
          </div>
          <div className="mt-2 truncate text-[14px] font-semibold">{parentId ? t("photos.newSubfolder") : t("photos.newFolder")}</div>
        </button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={parentId ? t("photos.newSubfolder") : t("photos.newFolder")}>
        {open && <FolderNameForm submit={(n) => create.mutate(n)} busy={create.isPending} error={create.error} label={t("photos.create")} />}
      </Modal>
    </>
  );
}

// ---- Gallery or list -----------------------------------------------------------------

type ViewMode = "grid" | "list";
type SortKey = "name" | "folders" | "count" | "end";

/** Gallery or list, remembered per device type (like the file manager); all toggles on a page stay in step. */
const VIEW_EVENT = "intersphere-folder-view";
function readView(key: string): ViewMode {
  try {
    return localStorage.getItem(key) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}
function useFolderView(): [ViewMode, (v: ViewMode) => void] {
  const desktop = useIsDesktop();
  const key = desktop ? "intersphere.photos.folders.view.desktop" : "intersphere.photos.folders.view";
  const value = useSyncExternalStore(
    (on) => (window.addEventListener(VIEW_EVENT, on), () => window.removeEventListener(VIEW_EVENT, on)),
    () => readView(key),
  );
  return [
    value,
    (v) => {
      try {
        localStorage.setItem(key, v);
      } catch {
        /* private mode */
      }
      window.dispatchEvent(new Event(VIEW_EVENT));
    },
  ];
}

function ViewToggle() {
  const { t } = useT();
  const [mode, setMode] = useFolderView();
  return (
    <div className="flex rounded-xl border border-line bg-surface p-0.5">
      {(["grid", "list"] as const).map((m) => (
        <button
          key={m}
          onClick={() => setMode(m)}
          className={cn("rounded-[10px] p-2", mode === m ? "bg-surface-2 text-fg" : "text-subtle hover:text-fg")}
          aria-label={m === "grid" ? t("files.gridView") : t("files.listView")}
          aria-pressed={mode === m}
        >
          {m === "grid" ? <LayoutGrid className="size-4" /> : <List className="size-4" />}
        </button>
      ))}
    </div>
  );
}

function usePeriod() {
  const { locale } = useT();
  return (f: Pick<PhotoFolder, "start" | "end">) => {
    if (!f.end) return null;
    const a = new Date(f.start ?? f.end);
    const b = new Date(f.end);
    const y = (d: Date) => d.getUTCFullYear();
    const month = (d: Date, year: boolean) => d.toLocaleDateString(locale, { month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
    if (y(a) !== y(b)) return `${y(a)} – ${y(b)}`;
    if (a.getUTCMonth() === b.getUTCMonth()) return month(b, true);
    return `${month(a, false)} – ${month(b, true)}`;
  };
}

function sortFolders(list: PhotoFolder[], key: SortKey, dir: 1 | -1, locale: string) {
  const val = (f: PhotoFolder) => (key === "folders" ? f.folders : key === "count" ? f.count : key === "end" ? (f.end ? Date.parse(f.end) : 0) : 0);
  return [...list].sort((a, b) => (key === "name" ? a.name.localeCompare(b.name, locale, { numeric: true, sensitivity: "base" }) : val(a) - val(b)) * dir);
}

/** Sub-folders as tiles or as a list (table with columns on the desktop). */
function FolderCollection({ folders, parentId }: { folders: PhotoFolder[]; parentId: string | null }) {
  const { t, locale } = useT();
  const [mode] = useFolderView();
  const desktop = useIsDesktop();
  const navigate = useNavigate();
  const period = usePeriod();
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem("intersphere.photos.folders.sort") ?? "null") as { key: SortKey; dir: 1 | -1 } | null;
      if (v && ["name", "folders", "count", "end"].includes(v.key)) return v;
    } catch {
      /* default */
    }
    return { key: "name", dir: 1 };
  });
  const onSort = (k: string) => {
    const key = k as SortKey;
    // Names start A→Z, numbers and dates start with the largest/newest.
    const next = { key, dir: (sort.key === key ? -sort.dir : key === "name" ? 1 : -1) as 1 | -1 };
    setSort(next);
    try {
      localStorage.setItem("intersphere.photos.folders.sort", JSON.stringify(next));
    } catch {
      /* private mode */
    }
  };
  const sorted = useMemo(() => sortFolders(folders, sort.key, sort.dir, locale), [folders, sort.key, sort.dir, locale]);
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null);

  const defs: Column<PhotoFolder>[] = [
    {
      id: "name",
      label: t("table.name"),
      width: "minmax(16rem,1fr)",
      sort: "name",
      required: true,
      render: (f) => (
        <span className="flex min-w-0 items-center gap-3">
          <FolderThumb f={f} className="size-9 rounded-lg" />
          <span className="truncate text-[14px] font-medium text-fg">{f.name}</span>
        </span>
      ),
    },
    { id: "folders", label: t("photos.subfolders"), width: "7.5rem", align: "right", sort: "folders", render: (f) => (f.folders ? formatNumber(f.folders, locale) : dash) },
    { id: "count", label: t("photos.photosInFolder"), width: "7rem", align: "right", sort: "count", render: (f) => formatNumber(f.count, locale) },
    { id: "period", label: t("photos.period"), width: "11rem", sort: "end", render: (f) => period(f) ?? dash },
    { id: "newest", label: t("photos.newest"), width: "8.5rem", align: "right", sort: "end", defaultVisible: false, render: (f) => date(f.end) ?? dash },
    { id: "path", label: t("photos.path"), width: "minmax(10rem,0.8fr)", defaultVisible: false, render: (f) => <span className="truncate">{f.path}</span> },
  ];
  const table = useTableColumns("photoFolders", defs);

  if (mode === "grid")
    return (
      <div className={gridCols}>
        {parentId === null && <NewFolderTile parentId={null} />}
        {folders.map((f) => (
          <FolderTile key={f.id} f={f} />
        ))}
        {parentId !== null && <NewFolderTile parentId={parentId} />}
      </div>
    );

  return (
    <div className="px-4 sm:px-0">
      <Card className="overflow-hidden p-0">
        {desktop ? (
          <>
            <TableHead table={table} sort={{ ...sort, onSort }} />
            {sorted.map((f) => (
              <div
                key={f.id}
                onClick={() => navigate(`/photos/folders/${f.id}`)}
                style={{ gridTemplateColumns: table.template }}
                className="grid h-12 cursor-pointer items-center border-b border-line pr-1 transition hover:bg-surface-2"
              >
                <div />
                <TableCells table={table} row={f} />
                <div />
              </div>
            ))}
          </>
        ) : (
          <>
            <MobileSortHead
              options={[
                { key: "name", label: t("files.sortName") },
                { key: "count", label: t("photos.photosInFolder") },
                { key: "end", label: t("table.date") },
              ]}
              sort={{ ...sort, onSort }}
            />
            <ul>
              {sorted.map((f) => (
                <li key={f.id} className="border-b border-line">
                  <Link to={`/photos/folders/${f.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                    <FolderThumb f={f} className="size-12 rounded-xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{f.name}</span>
                      <span className="block truncate text-[12.5px] text-subtle">
                        {[f.folders ? t("photos.folderCount", { n: formatNumber(f.folders, locale) }) : null, t("photos.items", { n: formatNumber(f.count, locale) }), period(f)]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-subtle" />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        <NewFolderTile parentId={parentId} row />
      </Card>
    </div>
  );
}

function FolderThumb({ f, className }: { f: PhotoFolder; className?: string }) {
  const blur = placeholderUrl(f.thumbhash);
  return (
    <span className={cn("relative shrink-0 overflow-hidden bg-surface-2 bg-cover bg-center", className)} style={blur ? { backgroundImage: `url(${blur})` } : undefined}>
      {f.cover ? (
        <img src={thumb(f.cover)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center text-subtle">
          <Folder className="size-1/2" strokeWidth={1.6} />
        </span>
      )}
      <span className="absolute right-0.5 bottom-0.5 flex size-4 items-center justify-center rounded-[5px] bg-black/55 text-white">
        <Folder className="size-2.5" strokeWidth={2.5} />
      </span>
    </span>
  );
}

/** The "Ordner" tab on the photos page: top-level folders. */
export function FoldersRoot() {
  const { t } = useT();
  const root = useRootFolders();
  if (root.isLoading) return <GridSkeleton count={8} />;
  if (root.isError) return <Notice tone="danger">{errorMessage(t, root.error)}</Notice>;
  const list = root.data?.folders ?? [];
  return (
    <>
      <div className="mb-3 flex justify-end px-4 sm:px-0">
        <ViewToggle />
      </div>
      <FolderCollection folders={list} parentId={null} />
      {!list.length && (
        <div className="mt-5 px-4 sm:px-0">
          <Card className="px-6 py-10 text-center text-[14.5px] text-muted">{t("photos.noFolders")}</Card>
        </div>
      )}
    </>
  );
}

export function FolderPage() {
  const { data: conns, isLoading } = useConnections();
  if (isLoading) return <Spinner />;
  if (!conns?.find((c) => c.service === "immich" && c.connected)) return <ComingSoonPage service="immich" />;
  return <FolderInner />;
}

function FolderInner() {
  const { t, locale } = useT();
  const id = useParams().id!;
  const navigate = useNavigate();
  const folder = useFolder(id);
  const [withSub, setWithSub] = useState(false);
  const hasSub = !!folder.data?.folders.length;
  const [view] = useFolderView();
  const assets = useFolderAssets(id, withSub && hasSub);
  const [viewer, setViewer] = useState<number | null>(null);
  const desktop = useIsDesktop();
  const [newestLast] = usePref(NEWEST_LAST_PREF, false);
  const [sheet, setSheet] = useState(false);
  // The photos in the chosen order (newest at the bottom: oldest first, opening at the end).
  const items = useMemo(() => {
    const list = assets.data?.assets ?? [];
    return newestLast ? [...list].reverse() : list;
  }, [assets.data, newestLast]);
  const back = folder.data?.trail.at(-1);
  const goBack = () => navigate(back ? `/photos/folders/${back.id}` : "/photos?tab=folders");

  const content = folder.isError ? (
    <Notice tone="danger">{errorMessage(t, folder.error)}</Notice>
  ) : !folder.data ? (
    <GridSkeleton count={8} />
  ) : (
    <>
      {(desktop || folder.data.folders.length > 0) && (
        <>
          <div className="mb-3 flex items-center justify-between gap-2 px-4 sm:px-0">
            <h2 className="font-display text-[20px] font-extrabold tracking-tight">
              {t("photos.subfolders")}
              <span className="ml-2 text-[14px] font-semibold text-subtle">{formatNumber(folder.data.folders.length, locale)}</span>
            </h2>
            <ViewToggle />
          </div>
          <FolderCollection folders={folder.data.folders} parentId={id} />
        </>
      )}

      {folder.data.pending && (
        <p className={cn("flex items-center gap-2 px-4 text-[13px] text-subtle sm:px-0", desktop || folder.data.folders.length ? "mt-6" : "mt-1")}>
          <Spinner className="size-3.5" /> {t("photos.albumsPending")}
        </p>
      )}
      {(
        <>
          <div className={cn("mb-3 flex items-center justify-between gap-2 px-4 sm:px-0", desktop || folder.data.folders.length ? "mt-8" : "mt-1")}>
            <h2 className="font-display text-[20px] font-extrabold tracking-tight">
              {t("photos.albumsInFolder")}
              <span className="ml-2 text-[14px] font-semibold text-subtle">{formatNumber(folder.data.albums.length, locale)}</span>
            </h2>
            {!desktop && !folder.data.folders.length && <ViewToggle />}
          </div>
          {view === "list" && folder.data.albums.length > 0 ? (
            <AlbumRows albums={folder.data.albums} folderId={id} />
          ) : (
            <div className={gridCols}>
              {folder.data.albums.map((a) => (
                <AlbumTile key={a.id} a={a} />
              ))}
              <NewAlbumTile folderId={id} />
            </div>
          )}
        </>
      )}

      <div className={cn("mb-3 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-0", desktop || folder.data.folders.length || folder.data.albums.length ? "mt-8" : "mt-1")}>
        <h2 className="font-display text-[20px] font-extrabold tracking-tight">
          {withSub && hasSub ? t("photos.photosInFolder") : folder.data.albums.length ? t("photos.loosePhotos") : t("photos.photosInFolder")}
          {assets.data && <span className="ml-2 text-[14px] font-semibold text-subtle">{formatNumber(items.length, locale)}</span>}
        </h2>
        <div className="flex items-center gap-2">
          {hasSub && (
            <Segmented
              value={withSub ? "all" : "here"}
              onChange={(v) => setWithSub(v === "all")}
              options={[
                { value: "here", label: t("photos.onlyHere") },
                { value: "all", label: t("photos.withSubfolders") },
              ]}
            />
          )}
          
        </div>
      </div>
      {assets.data?.truncated && (
        <p className="mb-3 px-4 text-[13px] text-subtle sm:px-0">{t("photos.folderTruncated", { n: formatNumber(items.length, locale) })}</p>
      )}
      {assets.isError ? (
        <Notice tone="danger">{errorMessage(t, assets.error)}</Notice>
      ) : assets.isLoading || assets.data?.pending ? (
        // While the albums' folders are worked out, the photos without an album are not known yet.
        <GridSkeleton count={12} />
      ) : !items.length ? (
        <div className="px-4 sm:px-0">
          <Card className="px-6 py-10 text-center text-[14px] text-muted">{folder.data.albums.length ? t("photos.noLoosePhotos") : t("photos.folderEmpty")}</Card>
        </div>
      ) : (
        <GridZoom>
          <PhotoGrid assets={items} onOpen={setViewer} />
        </GridZoom>
      )}
    </>
  );

  return (
    <PhotoSelectionProvider key={id + withSub} folderId={withSub && hasSub ? undefined : id} inspector={desktop}>
      <div className="-mx-4 sm:mx-0">
        <PhotoTopBar
          back={{ label: back?.name ?? t("photos.folders"), onClick: goBack }}
          title={folder.data?.name ?? " "}
          subtitle={folder.data ? [t("photos.folders"), ...folder.data.trail.map((p) => p.name)].join(" › ") : undefined}
          actions={
            <>
              {desktop && folder.data && <PinButton spec={{ kind: "photoFolder", target: id, label: folder.data.name }} className={ROUND_PIN} />}
              {desktop && <BarPanelButton />}
              {items.length > 0 && <BarSelectButton />}
              <BarButton label={t("photos.options")} onClick={() => setSheet(true)}>
                <MoreHorizontal />
              </BarButton>
              {folder.data && <FolderMenu id={id} name={folder.data.name} parentId={folder.data.parentId} round />}
            </>
          }
        />
        <WithPhotoPanel>
          <PhotoFrame key={id + withSub} stickBottom={newestLast} footer={<PhotoDock current="folders" />}>
            {content}
          </PhotoFrame>
        </WithPhotoPanel>
      </div>
      <PhotoOptionsSheet open={sheet} onClose={() => setSheet(false)} grid />
      {viewer !== null && items.length > 0 && <PhotoViewer assets={items} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </PhotoSelectionProvider>
  );
}

/** New subfolder, rename, move and delete a folder. */
function FolderMenu({ id, name, parentId, round }: { id: string; name: string; parentId: string | null; round?: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"menu" | "rename" | "move" | "delete" | null>(null);
  const relocate = useMutation({
    mutationFn: (patch: { name?: string; parentId?: string | null }) => api<{ id: string }>(`/photos/folders/${id}`, { method: "PATCH", body: patch }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["photos"] });
      setDialog(null);
      if (res.id !== id) navigate(`/photos/folders/${res.id}`, { replace: true });
    },
  });
  const del = useMutation({
    mutationFn: () => api(`/photos/folders/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: foldersKey });
      navigate(parentId ? `/photos/folders/${parentId}` : "/photos?tab=folders", { replace: true });
    },
  });
  const row = "flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-medium hover:bg-surface-2 [&>svg]:size-5";
  const open = (d: typeof dialog) => (relocate.reset(), setDialog(d));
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
          <button className={row} onClick={() => open("rename")}>
            <PencilLine className="text-muted" />
            {t("files.rename")}
          </button>
          <button className={cn(row, "border-t border-line")} onClick={() => open("move")}>
            <FolderInput className="text-muted" />
            {t("photos.moveFolder")}
          </button>
          <button className={cn(row, "border-t border-line text-danger")} onClick={() => setDialog("delete")}>
            <Trash2 />
            {t("photos.deleteFolder")}
          </button>
        </div>
      </Modal>
      <Modal open={dialog === "rename"} onClose={() => !relocate.isPending && setDialog(null)} title={t("files.rename")}>
        <p className="mb-4 text-[13px] text-subtle">{t("photos.folderRebuild")}</p>
        {dialog === "rename" && <FolderNameForm initial={name} submit={(n) => relocate.mutate({ name: n })} busy={relocate.isPending} error={relocate.error} label={t("common.save")} />}
      </Modal>
      <Modal open={dialog === "move"} onClose={() => !relocate.isPending && setDialog(null)} title={t("photos.moveFolder")}>
        <p className="mb-3 text-[13px] text-subtle">{t("photos.folderRebuild")}</p>
        {relocate.error && <Notice tone="danger">{errorMessage(t, relocate.error)}</Notice>}
        {relocate.isPending ? (
          <Spinner className="mx-auto my-6" />
        ) : (
          <FolderList top={parentId !== null} exclude={id} onPick={(target) => target !== parentId && relocate.mutate({ parentId: target })} />
        )}
      </Modal>
      <Modal open={dialog === "delete"} onClose={() => setDialog(null)} title={t("photos.deleteFolder")}>
        <p className="mb-5 text-[14.5px] text-muted">{t("photos.deleteFolderConfirm", { name })}</p>
        {del.error && <Notice tone="danger">{errorMessage(t, del.error)}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDialog(null)}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
            {t("photos.deleteFolder")}
          </Button>
        </div>
      </Modal>
    </>
  );
}
