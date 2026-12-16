import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Folder, FolderInput, MoreHorizontal, PencilLine, Plus, Trash2 } from "lucide-react";
import { api, useConnections } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { foldersKey, placeholderUrl, thumb, useFolder, useFolderAssets, useRootFolders, type PhotoFolder } from "@/lib/photos";
import { Button, Card, Modal, Notice, Segmented, Spinner, cn } from "@/components/ui";
import { GridSizeControl, GridSkeleton, GridZoom, PhotoGrid } from "@/components/photos/PhotoGrid";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { PhotoPanelButton, PhotoSelectionProvider, SelectButton, WithPhotoPanel } from "@/components/photos/Selection";
import { FolderList, FolderNameForm } from "@/components/photos/FolderPicker";
import { PinButton } from "@/components/PinButton";
import { ComingSoonPage } from "@/pages/ComingSoon";

/**
 * Photo folders. Immich has none, so the user's Immich tags are shown as a folder tree
 * ("Urlaub/2019/Rom") and new folders are written back as tags. A folder shows its
 * sub-folders first, then the photos that lie directly in it (or, switched over, also those
 * of all sub-folders).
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

function NewFolderTile({ parentId }: { parentId: string | null }) {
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
      <button onClick={() => (create.reset(), setOpen(true))} className="group min-w-0 self-start text-left">
        <div className="flex aspect-square items-center justify-center rounded-2xl border-2 border-dashed border-line-strong text-subtle transition group-hover:border-accent group-hover:text-accent">
          <Plus className="size-9" />
        </div>
        <div className="mt-2 truncate text-[14px] font-semibold">{parentId ? t("photos.newSubfolder") : t("photos.newFolder")}</div>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={parentId ? t("photos.newSubfolder") : t("photos.newFolder")}>
        {open && <FolderNameForm submit={(n) => create.mutate(n)} busy={create.isPending} error={create.error} label={t("photos.create")} />}
      </Modal>
    </>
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
      <div className={gridCols}>
        <NewFolderTile parentId={null} />
        {list.map((f) => (
          <FolderTile key={f.id} f={f} />
        ))}
      </div>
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
  const assets = useFolderAssets(id, withSub && hasSub);
  const [viewer, setViewer] = useState<number | null>(null);
  const items = assets.data?.assets ?? [];
  const back = folder.data?.trail.at(-1);

  return (
    <PhotoSelectionProvider key={id + withSub} folderId={withSub && hasSub ? undefined : id} inspector>
      <div className="-mx-4 sm:mx-0">
        <div className="px-4 sm:px-0">
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => navigate(back ? `/photos/folders/${back.id}` : "/photos?tab=folders")}
              className="-ml-1 flex min-w-0 items-center gap-0.5 text-[15px] font-semibold text-accent"
            >
              <ChevronLeft className="size-5 shrink-0" />
              <span className="truncate">{back?.name ?? t("photos.folders")}</span>
            </button>
            <div className="flex gap-2">
              <PhotoPanelButton />
              {items.length > 0 && <SelectButton />}
              {folder.data && <FolderMenu id={id} name={folder.data.name} parentId={folder.data.parentId} />}
            </div>
          </div>
          {folder.data && folder.data.trail.length > 0 && (
            <nav className="no-scrollbar mt-2 flex items-center gap-1 overflow-x-auto text-[12.5px] text-subtle">
              <Link to="/photos?tab=folders" className="shrink-0 hover:text-fg">
                {t("photos.folders")}
              </Link>
              {folder.data.trail.map((p) => (
                <span key={p.id} className="flex shrink-0 items-center gap-1">
                  <ChevronRight className="size-3.5" />
                  <Link to={`/photos/folders/${p.id}`} className="hover:text-fg">
                    {p.name}
                  </Link>
                </span>
              ))}
            </nav>
          )}
          <div className="mt-2 mb-5 flex items-center gap-2">
            <h1 className="font-display min-w-0 truncate text-[30px] leading-tight font-extrabold tracking-tight md:text-[38px]">{folder.data?.name ?? " "}</h1>
            {folder.data && <PinButton spec={{ kind: "photoFolder", target: id, label: folder.data.name }} />}
          </div>
        </div>

        {folder.isError ? (
          <Notice tone="danger">{errorMessage(t, folder.error)}</Notice>
        ) : !folder.data ? (
          <GridSkeleton count={8} />
        ) : (
          <>
            <div className={gridCols}>
              {folder.data.folders.map((f) => (
                <FolderTile key={f.id} f={f} />
              ))}
              <NewFolderTile parentId={id} />
            </div>

            <div className="mt-8 mb-3 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-0">
              <h2 className="font-display text-[20px] font-extrabold tracking-tight">
                {t("photos.photosInFolder")}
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
                {items.length > 0 && <GridSizeControl />}
              </div>
            </div>
            {assets.data?.truncated && (
              <p className="mb-3 px-4 text-[13px] text-subtle sm:px-0">{t("photos.folderTruncated", { n: formatNumber(items.length, locale) })}</p>
            )}
            {assets.isError ? (
              <Notice tone="danger">{errorMessage(t, assets.error)}</Notice>
            ) : assets.isLoading ? (
              <GridSkeleton count={12} />
            ) : !items.length ? (
              <div className="px-4 sm:px-0">
                <Card className="px-6 py-10 text-center text-[14px] text-muted">{t("photos.folderEmpty")}</Card>
              </div>
            ) : (
              <WithPhotoPanel>
                <GridZoom>
                  <PhotoGrid assets={items} onOpen={setViewer} />
                </GridZoom>
              </WithPhotoPanel>
            )}
          </>
        )}
        {viewer !== null && items.length > 0 && <PhotoViewer assets={items} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
      </div>
    </PhotoSelectionProvider>
  );
}

/** New subfolder, rename, move and delete a folder. */
function FolderMenu({ id, name, parentId }: { id: string; name: string; parentId: string | null }) {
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
      <button onClick={() => setDialog("menu")} className="rounded-xl border border-line bg-surface p-2 text-muted hover:text-fg" aria-label={t("files.actions")}>
        <MoreHorizontal className="size-4" />
      </button>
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
