import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, CalendarClock, CheckCircle2, Download, FolderInput, FolderMinus, Heart, ImagePlus, Link2, Lock, Plus, Trash2, X } from "lucide-react";
import { EditDetailsDialog } from "./EditDetails";
import { AddToFolderDialog } from "./FolderPicker";
import { api } from "@/lib/api";
import { download } from "@/lib/download";
import { errorMessage, useT } from "@/lib/i18n";
import { dropThumbs, original, thumb, useAlbums, useIsMine } from "@/lib/photos";
import { AlbumFolderField } from "@/components/photos/FolderPicker";
import { Button, Input, Modal, Notice, Spinner, cn } from "@/components/ui";
import { ShareLinkDialog, type ShareOptions } from "@/components/ShareLinkDialog";
import { PanelToggle, PhotoInspector, usePhotoPanel } from "./Inspector";

/**
 * Selecting photos: a provider per page; tiles read it (components/photos/PhotoGrid.tsx Tile).
 * Phones: "Auswählen" or a long press starts it. Desktop: also ⌘/Strg/Shift-click or the
 * circle on a tile.
 */
interface Ctx {
  active: boolean;
  selected: Set<string>;
  /** `owner`: the photo's Immich user, so actions for one's own photos can leave out the others. */
  toggle: (id: string, owner?: string) => void;
  owners: ReadonlyMap<string, string>;
  start: () => void;
  clear: () => void;
  /** The photo viewed last: shown in the info panel when nothing is selected. */
  focus: string | null;
  setFocus: (id: string | null) => void;
  panel: { available: boolean; shown: boolean; setOpen: (v: boolean) => void };
}

export type SelectionAction = { key: string; label: string; icon: ReactNode; onClick: () => void; danger?: boolean; hidden?: boolean; busy?: boolean; /** Nothing selected that it applies to. */ off?: boolean };

const SelectionContext = createContext<Ctx | null>(null);
export const usePhotoSelection = () => useContext(SelectionContext);

export function PhotoSelectionProvider({
  children,
  albumId,
  folderId,
  inspector = false,
  actions,
}: {
  children: ReactNode;
  albumId?: string;
  /** Photos lie directly in this folder (Immich tag): offers "Aus Ordner". */
  folderId?: string;
  inspector?: boolean;
  /** Replaces the usual actions, for places with rules of their own (trash, archive). `done` refreshes and ends the selection. */
  actions?: (ids: string[], done: () => void) => SelectionAction[];
}) {
  const [active, setActive] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const panel = usePhotoPanel(inspector);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const clear = useCallback(() => {
    setActive(false);
    setSelected(new Set());
  }, []);
  const [owners] = useState(() => new Map<string, string>());
  const toggle = useCallback((id: string, owner?: string) => {
    if (owner) owners.set(id, owner);
    setActive(true);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [owners]);
  const ctx = useMemo<Ctx>(
    () => ({ active, selected, toggle, owners, start: () => setActive(true), clear, focus, setFocus, panel }),
    [active, selected, toggle, owners, clear, focus, panel],
  );

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("[role=dialog]") && clear();
    // Capture phase: runs before a dialog's own Escape handler closes it.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, clear]);

  return (
    <SelectionContext.Provider value={ctx}>
      {children}
      {active && <SelectionBar albumId={albumId} folderId={folderId} custom={actions} />}
      {/* Room so the bar never covers the last photos. */}
      {active && <div className="h-48 sm:h-36" aria-hidden />}
    </SelectionContext.Provider>
  );
}

/** Grid and info panel side by side; the panel starts level with the grid. */
export function WithPhotoPanel({ children }: { children: ReactNode }) {
  const sel = usePhotoSelection();
  if (!sel?.panel.shown) return <>{children}</>;
  return (
    <div className="flex items-start gap-6">
      <div className="min-w-0 flex-1">{children}</div>
      <PhotoInspector selected={[...sel.selected]} focus={sel.focus} onClose={() => sel.panel.setOpen(false)} />
    </div>
  );
}

/** Header button that brings a hidden info panel back. */
export function PhotoPanelButton() {
  const sel = usePhotoSelection();
  if (!sel?.panel.available || sel.panel.shown) return null;
  return <PanelToggle onOpen={() => sel.panel.setOpen(true)} />;
}

/** "Auswählen" / "Fertig" in the page header. */
export function SelectButton() {
  const { t } = useT();
  const sel = usePhotoSelection();
  if (!sel) return null;
  return (
    <Button size="sm" variant={sel.active ? "primary" : "secondary"} icon={<CheckCircle2 className="size-4" />} onClick={() => (sel.active ? sel.clear() : sel.start())}>
      {sel.active ? t("common.done") : t("files.select")}
    </Button>
  );
}

function SelectionBar({ albumId, folderId, custom }: { albumId?: string; folderId?: string; custom?: (ids: string[], done: () => void) => SelectionAction[] }) {
  const { t } = useT();
  const sel = usePhotoSelection()!;
  const qc = useQueryClient();
  const ids = [...sel.selected];
  const n = ids.length;
  // Immich refuses to change someone else's photos: these actions take only the user's own, with their number.
  const isMine = useIsMine();
  const mine = ids.filter((id) => isMine(sel.owners.get(id)));
  const own = (label: string) => (mine.length < n ? `${label} (${mine.length})` : label);
  const [dialog, setDialog] = useState<"album" | "folder" | "details" | "share" | "lock" | "delete" | null>(null);
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["photos"] });
    sel.clear();
  };
  const fav = useMutation({ mutationFn: () => api("/photos/favorite", { method: "PUT", body: { ids: mine, favorite: true } }), onSuccess: done });
  const remove = useMutation({ mutationFn: () => api(`/photos/albums/${albumId}/remove`, { body: { ids } }), onSuccess: done });
  const unfolder = useMutation({ mutationFn: () => api(`/photos/folders/${folderId}/remove`, { body: { ids } }), onSuccess: done });

  const archive = useMutation({ mutationFn: () => api("/photos/cleanup/archive", { method: "PUT", body: { ids: mine, archived: true } }), onSuccess: done });

  const actions: SelectionAction[] = custom?.(ids, done) ?? [
    { key: "album", label: t("photos.addToAlbum"), icon: <ImagePlus />, onClick: () => setDialog("album") },
    { key: "folder", label: own(t("photos.toFolder")), icon: <FolderInput />, off: !mine.length, onClick: () => setDialog("folder") },
    { key: "details", label: own(t("photos.edit.action")), icon: <CalendarClock />, off: !mine.length, onClick: () => setDialog("details") },
    { key: "share", label: t("share.link"), icon: <Link2 />, onClick: () => setDialog("share") },
    { key: "download", label: t("files.download"), icon: <Download />, onClick: () => download(ids.map((id) => ({ url: original(id) }))) },
    { key: "fav", label: own(t("files.favorite")), icon: <Heart />, off: !mine.length, onClick: () => fav.mutate(), busy: fav.isPending },
    { key: "archive", label: own(t("photos.archiveAction")), icon: <Archive />, off: !mine.length, onClick: () => archive.mutate(), busy: archive.isPending },
    { key: "lock", label: own(t("photos.lockAction")), icon: <Lock />, off: !mine.length, onClick: () => setDialog("lock") },
    { key: "remove", label: t("photos.removeFromAlbum"), icon: <FolderMinus />, onClick: () => remove.mutate(), hidden: !albumId, busy: remove.isPending },
    { key: "unfolder", label: t("photos.removeFromFolder"), icon: <FolderMinus />, onClick: () => unfolder.mutate(), hidden: !folderId, busy: unfolder.isPending },
    { key: "delete", label: own(t("common.delete")), icon: <Trash2 />, off: !mine.length, onClick: () => setDialog("delete"), danger: true },
  ];

  return (
    <>
      <div className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-30 mx-auto max-w-2xl rounded-3xl border border-line glass p-2 shadow-float animate-fade-up md:bottom-6">
        <div className="flex items-center justify-between px-2 pb-1.5 text-[13px]">
          <button onClick={sel.clear} className="flex items-center gap-1 font-semibold text-accent">
            <X className="size-4" />
            {t("common.cancel")}
          </button>
          <span className="font-semibold">{n ? t("files.selectedCount", { n }) : t("photos.tapToSelect")}</span>
          <span className="w-16" />
        </div>
        <div className="grid grid-cols-4 gap-1 sm:flex sm:flex-wrap sm:justify-center">
          {actions
            .filter((a) => !a.hidden)
            .map((a) => (
              <button
                key={a.key}
                disabled={n === 0 || a.busy || a.off}
                onClick={a.onClick}
                className={cn(
                  "flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 py-2 sm:min-w-[4.6rem] sm:shrink-0 sm:px-2 text-[11.5px] font-medium hover:bg-surface-2 disabled:opacity-40 [&>svg]:size-5",
                  a.danger ? "text-danger" : "text-fg",
                )}
              >
                {a.icon}
                <span className="line-clamp-2 text-center leading-tight sm:whitespace-nowrap">{a.label}</span>
              </button>
            ))}
        </div>
      </div>
      {dialog === "folder" && <AddToFolderDialog ids={mine} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "album" && <AlbumPickerDialog ids={ids} folderId={folderId} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "details" && <EditDetailsDialog ids={mine} onClose={() => setDialog(null)} onDone={sel.clear} />}
      {dialog === "share" && (
        <ShareLinkDialog
          title={t("share.link")}
          subject={t("photos.items", { n })}
          create={(opts: ShareOptions) => api<{ url: string }>("/photos/share", { body: { ...opts, assetIds: ids } })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "lock" && <LockDialog ids={mine} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "delete" && <DeleteDialog ids={mine} onClose={() => setDialog(null)} onDone={done} />}
    </>
  );
}

function LockDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const lock = useMutation({
    mutationFn: () => api("/photos/cleanup/locked/add", { body: { ids } }),
    onSuccess: () => {
      void dropThumbs(ids);
      onDone();
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={t("photos.locked")}>
      <p className="mb-5 text-[14.5px] text-muted">{t("photos.lockConfirm", { n: ids.length })}</p>
      {lock.error && <Notice tone="danger">{errorMessage(t, lock.error)}</Notice>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button variant="primary" loading={lock.isPending} onClick={() => lock.mutate()}>
          {t("photos.lockAction")}
        </Button>
      </div>
    </Modal>
  );
}

function DeleteDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const del = useMutation({ mutationFn: () => api("/photos/assets/trash", { body: { ids } }), onSuccess: () => (onDone(), onClose()) });
  return (
    <Modal open onClose={onClose} title={t("common.delete")}>
      <p className="mb-5 text-[14.5px] text-muted">{t("photos.deleteConfirm", { n: ids.length })}</p>
      {del.error && <Notice tone="danger">{errorMessage(t, del.error)}</Notice>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
          {t("common.delete")}
        </Button>
      </div>
    </Modal>
  );
}

/** Pick an album for the selected photos – or create a new one with them. */
export function AlbumPickerDialog({ ids, folderId, onClose, onDone }: { ids: string[]; folderId?: string; onClose: () => void; onDone: () => void }) {
  const { t, locale } = useT();
  const albums = useAlbums();
  const [name, setName] = useState("");
  // A new album goes into the folder the photos were picked in, unless changed.
  const [folder, setFolder] = useState<string | null>(folderId ?? null);
  const add = useMutation({
    mutationFn: (albumId: string) => api(`/photos/albums/${albumId}/assets`, { method: "PUT", body: { ids } }),
    onSuccess: () => (onDone(), onClose()),
  });
  const create = useMutation({
    mutationFn: () => api("/photos/albums", { body: { name: name.trim(), assetIds: ids, folderId: folder } }),
    onSuccess: () => (onDone(), onClose()),
  });
  return (
    <Modal open onClose={onClose} title={t("photos.addToAlbum")}>
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("photos.newAlbumName")} />
        <Button type="submit" variant="primary" icon={<Plus className="size-4" />} loading={create.isPending} disabled={!name.trim()}>
          {t("photos.newAlbum")}
        </Button>
      </form>
      {name.trim() && (
        <div className="-mt-2 mb-4">
          <AlbumFolderField value={folder} onChange={setFolder} />
        </div>
      )}
      {(add.error || create.error) && <Notice tone="danger">{errorMessage(t, add.error ?? create.error)}</Notice>}
      {albums.isLoading ? (
        <Spinner />
      ) : (
        <div className="-mx-2 max-h-[45vh] overflow-y-auto">
          {(albums.data ?? []).map((a) => (
            <button
              key={a.id}
              disabled={add.isPending}
              onClick={() => add.mutate(a.id)}
              className="flex w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left hover:bg-surface-2 disabled:opacity-50"
            >
              <span className="size-11 shrink-0 overflow-hidden rounded-xl bg-surface-2">
                {a.cover && <img src={thumb(a.cover)} alt="" loading="lazy" className="size-full object-cover" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-semibold">{a.name}</span>
                <span className="block text-[12px] text-subtle">{t("photos.items", { n: a.count.toLocaleString(locale) })}</span>
              </span>
              {add.isPending && add.variables === a.id && <Spinner className="size-4" />}
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}
