import { useCallback, useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, Copy, Download, ImageUp, ExternalLink, FileInput, FolderInput, PencilLine, Pin, PinOff, Share2, Star, Trash2, Eye, CloudUpload, SlidersHorizontal, AppWindow } from "lucide-react";
import { api, useConnections, useMe } from "@/lib/api";
import { usePaperlessUpload } from "@/components/documents/PaperlessUploads";
import { download } from "@/lib/download";
import { canWrite, downloadUrl, fileKind, folderRoute, fsBase, joinPath, OFFICE_KINDS, parentOf, useDrives, zipUrl, type FileEntry, type OpenAs } from "@/lib/files";
import { useShortcuts } from "@/lib/sidebar";
import { errorMessage, useT } from "@/lib/i18n";
import { ActionSheet, ContextMenu, MoveDialog, NameDialog, PhotoTargetDialog, ShareDialog, type SheetAction } from "./Dialogs";
import { openWithOptions, Viewer } from "./Viewer";
import { AreaPicker } from "@/components/areas/AreaPicker";
import { ImageEditor } from "@/components/editor";
import { copyName, editedName, editedType, fileSources, isEditableImage, overwriteFile, saveCopy, type SaveOption } from "@/lib/editSave";

type Dialog =
  | { kind: "menu"; entry: FileEntry; group?: Group }
  | { kind: "openWith"; entry: FileEntry }
  | { kind: "rename"; entry: FileEntry }
  | { kind: "move"; entries: FileEntry[]; mode: "move" | "copy" | "toNextcloud" }
  | { kind: "share"; entry: FileEntry }
  | { kind: "fileInto"; entries: FileEntry[] }
  | { kind: "photos"; entries: FileEntry[] }
  | { kind: "context"; entry: FileEntry; x: number; y: number; group?: Group }
  | { kind: "mkdir"; dir: string; drive?: string }
  | { kind: "newdoc"; dir: string; type: "docx" | "xlsx" | "pptx" }
  | { kind: "newtext"; dir: string; drive?: string }
  | null;

/** The marked items a menu acts on, and what to do afterwards (clear the selection). */
export type Group = { entries: FileEntry[]; done: () => void };

/** Only a selection of several items that contains the clicked one turns the menu into a bulk menu. */
const groupFor = (entry: FileEntry, group?: Group) => (group && group.entries.length > 1 && group.entries.some((e) => e.path === entry.path) ? group : undefined);

/**
 * Everything you can do with files, shared by all file views:
 * opening (viewer, folders, office), the item menu and its dialogs.
 */
export function useFileController() {
  const { t } = useT();
  const { services } = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);
  const connections = useConnections();
  const paperlessConnected = !!connections.data?.find((c) => c.service === "paperless" && c.connected);
  const { sendFromNextcloud, fileIntoArea, toPhotos } = usePaperlessUpload();
  const immichConnected = !!connections.data?.find((c) => c.service === "immich" && c.connected);
  const [viewer, setViewer] = useState<{ items: FileEntry[]; index: number; as?: OpenAs } | null>(null);
  const [editing, setEditing] = useState<FileEntry | null>(null);
  const shortcuts = useShortcuts();
  const drives = useDrives();
  const ncConnected = !!connections.data?.find((c) => c.service === "nextcloud" && c.connected);
  const canCopy = (e: FileEntry) => !e.drive || !!drives.data?.find((d) => d.id === e.drive)?.canCopy;
  const pinSpec = (e: FileEntry) => ({ kind: "folder" as const, target: e.path, drive: e.drive, label: e.name || drives.data?.find((d) => d.id === e.drive)?.name || "/" });

  const refresh = useCallback(
    (...dirs: string[]) => {
      for (const d of dirs) void qc.invalidateQueries({ queryKey: ["files", "folder", d] });
      // Drive folders are cheap to reload and keyed by drive, so refresh them all.
      void qc.invalidateQueries({ queryKey: ["files", "drive"] });
      void qc.invalidateQueries({ queryKey: ["files", "recent"] });
      void qc.invalidateQueries({ queryKey: ["files", "favorites"] });
      void qc.invalidateQueries({ queryKey: ["files", "search"] });
    },
    [qc],
  );

  const openOffice = useCallback(
    (e: FileEntry) => {
      if (services.office.enabled) return navigate(`/office?path=${encodeURIComponent(e.path)}`);
      if (e.fileId && services.nextcloud.url) window.open(`${services.nextcloud.url}/f/${e.fileId}`, "_blank", "noopener");
    },
    [services.office.enabled, services.nextcloud.url, navigate],
  );

  const open = useCallback(
    (e: FileEntry, siblings?: FileEntry[], as: OpenAs = "default") => {
      if (e.type === "dir") return navigate(folderRoute(e.path, e.drive));
      if (as === "default" && !e.drive && OFFICE_KINDS.includes(fileKind(e)) && services.office.enabled) return openOffice(e);
      const list = (siblings ?? [e]).filter((s) => s.type === "file");
      const index = Math.max(0, list.findIndex((s) => s.path === e.path));
      setViewer({ items: list, index, as });
    },
    [navigate, openOffice, services.office.enabled],
  );

  const toggleFavorite = useCallback(
    async (e: FileEntry) => {
      const favorite = !e.favorite;
      // Optimistic update in every cached list that contains the entry.
      qc.setQueriesData({ queryKey: ["files"] }, (old: unknown) => {
        const flip = (x: FileEntry) => (x.path === e.path ? { ...x, favorite } : x);
        if (Array.isArray(old)) return (old as FileEntry[]).map((x) => (x && typeof x === "object" && "path" in x ? flip(x) : x));
        if (old && typeof old === "object" && "items" in old) {
          const o = old as { self: FileEntry; items: FileEntry[] };
          return { ...o, items: o.items.map(flip) };
        }
        return old;
      });
      setViewer((v) => (v ? { ...v, items: v.items.map((x) => (x.path === e.path ? { ...x, favorite } : x)) } : v));
      try {
        await api("/files/favorite", { body: { path: e.path, favorite } });
      } finally {
        refresh(parentOf(e.path));
      }
    },
    [qc, refresh],
  );

  const removeMany = useCallback(
    async (entries: FileEntry[]) => {
      if (!entries.length) return false;
      const question = entries.length === 1 ? t("files.deleteConfirm", { name: entries[0].name }) : t("files.deleteManyConfirm", { n: entries.length });
      if (!confirm(question)) return false;
      const gone = new Set(entries.map((e) => e.path));
      try {
        await api(`${fsBase(entries[0].drive)}/delete`, { body: { paths: entries.map((e) => e.path) } });
        for (const e of entries) {
          const pinned = e.type === "dir" ? shortcuts.find({ kind: "folder", target: e.path, drive: e.drive }) : undefined;
          if (pinned) shortcuts.remove(pinned.id);
        }
        setViewer((v) => {
          if (!v) return v;
          const items = v.items.filter((x) => !gone.has(x.path));
          return items.length ? { items, index: Math.min(v.index, items.length - 1) } : null;
        });
        return true;
      } catch (err) {
        alert(errorMessage(t, err));
        return false;
      } finally {
        refresh(...new Set(entries.map((e) => parentOf(e.path))));
        void qc.invalidateQueries({ queryKey: ["files", "trash"] });
      }
    },
    [qc, refresh, t, shortcuts],
  );
  const remove = useCallback((e: FileEntry) => removeMany([e]), [removeMany]);

  const favoriteMany = useCallback(
    async (entries: FileEntry[]) => {
      // All on if any is off, otherwise all off – like most file managers.
      const favorite = entries.some((e) => !e.favorite);
      for (const e of entries) if (e.favorite !== favorite) await api("/files/favorite", { body: { path: e.path, favorite } }).catch(() => undefined);
      refresh(...new Set(entries.map((e) => parentOf(e.path))));
    },
    [refresh],
  );

  /** Folders come as ZIP (not on external drives). On iPhone/iPad apps this goes through the share sheet. */
  const downloadMany = useCallback((all: FileEntry[]) => {
    const entries = all.filter((e) => !(e.drive && e.type === "dir"));
    download(
      entries.map((e) =>
        e.type === "dir" ? { url: zipUrl(e.path), name: `${e.name}.zip` } : { url: downloadUrl(e.path, false, e.drive), name: e.name },
      ),
    );
  }, []);

  const isDoc = (e: FileEntry) => e.type === "file" && ["pdf", "image", ...OFFICE_KINDS].includes(fileKind(e));
  const isMedia = (e: FileEntry) => e.type === "file" && (e.mime.startsWith("image/") || e.mime.startsWith("video/"));

  /**
   * Actions for a selection of several items (toolbar on desktop, bar at the bottom on phones, right-click/long-press menu).
   * Actions that only fit some of the items (Zu Fotos, Ablegen in, An Paperless) act on those and say how many.
   * `counted` (menus) puts the number of items an action affects behind every label: "Löschen (6)".
   */
  const bulkActions = (entries: FileEntry[], done: () => void, counted = false): SheetAction[] => {
    const drive = entries[0]?.drive;
    const n = entries.length;
    const label = (text: string, count = n) => (counted || count !== n ? `${text} (${count})` : text);
    const docs = drive ? [] : entries.filter(isDoc);
    const media = drive ? [] : entries.filter(isMedia);
    const downloadable = entries.filter((e) => !(e.drive && e.type === "dir"));
    return [
      { key: "move", label: label(t("files.move")), icon: <FolderInput />, onClick: () => setDialog({ kind: "move", entries, mode: "move" }) },
      {
        key: "copy",
        label: label(t("files.copyAction")),
        icon: <Copy />,
        hidden: !!drive && !(canCopy(entries[0]) && entries.every((e) => e.type === "file")),
        onClick: () => setDialog({ kind: "move", entries, mode: "copy" }),
      },
      {
        key: "toNextcloud",
        label: label(t("drives.toNextcloud")),
        icon: <CloudUpload />,
        hidden: !drive || !ncConnected,
        onClick: () => setDialog({ kind: "move", entries, mode: "toNextcloud" }),
      },
      { key: "download", label: label(t("files.download"), downloadable.length), icon: <Download />, hidden: !downloadable.length, onClick: () => downloadMany(entries) },
      { key: "fav", label: label(t("files.favorite")), icon: <Star />, hidden: !!drive, onClick: () => void favoriteMany(entries).then(done) },
      {
        key: "pin",
        label: label(t("sidebar.pin")),
        icon: <Pin />,
        hidden: !entries.every((e) => e.type === "dir"),
        onClick: () => (shortcuts.add(entries.map(pinSpec)), done()),
      },
      {
        key: "fileInto",
        label: label(t("areas.fileInto"), docs.length),
        icon: <Archive />,
        hidden: !paperlessConnected || !docs.length,
        onClick: () => setDialog({ kind: "fileInto", entries: docs }),
      },
      {
        key: "photos",
        label: label(t("photos.toPhotos"), media.length),
        icon: <ImageUp />,
        hidden: !immichConnected || !media.length,
        onClick: () => setDialog({ kind: "photos", entries: media }),
      },
      {
        key: "paperless",
        label: label(t("documents.sendToPaperless"), docs.length),
        icon: <FileInput />,
        hidden: !paperlessConnected || !docs.length,
        onClick: () => (docs.forEach((e) => sendFromNextcloud(e.path)), done()),
      },
      { key: "delete", label: label(t("common.delete")), icon: <Trash2 />, danger: true, onClick: () => void removeMany(entries).then((ok) => ok && done()) },
    ];
  };

  const menuActions = (e: FileEntry) => {
    const kind = fileKind(e);
    const isOffice = OFFICE_KINDS.includes(kind);
    const nc = !e.drive;
    const pinned = e.type === "dir" ? shortcuts.find({ kind: "folder", target: e.path, drive: e.drive }) : undefined;
    return [
      { key: "open", label: t("common.open"), icon: <Eye />, onClick: () => (nc && isOffice ? openOffice(e) : open(e)) },
      { key: "openWith", label: t("openWith.menu"), icon: <AppWindow />, hidden: e.type === "dir", onClick: () => setDialog({ kind: "openWith", entry: e }) },
      { key: "edit", label: t("editor.edit"), icon: <SlidersHorizontal />, hidden: !isEditableImage(e), onClick: () => setEditing(e) },
      { key: "share", label: t("files.share"), icon: <Share2 />, hidden: !nc, onClick: () => setDialog({ kind: "share", entry: e }) },
      {
        key: "fav",
        label: e.favorite ? t("files.unfavorite") : t("files.favorite"),
        icon: <Star />,
        hidden: !nc,
        onClick: () => void toggleFavorite(e),
      },
      {
        key: "pin",
        label: pinned ? t("sidebar.unpin") : t("sidebar.pin"),
        icon: pinned ? <PinOff /> : <Pin />,
        hidden: e.type !== "dir",
        onClick: () => (pinned ? shortcuts.remove(pinned.id) : shortcuts.add([pinSpec(e)])),
      },
      { key: "rename", label: t("files.rename"), icon: <PencilLine />, onClick: () => setDialog({ kind: "rename", entry: e }) },
      { key: "move", label: t("files.move"), icon: <FolderInput />, onClick: () => setDialog({ kind: "move", entries: [e], mode: "move" }) },
      {
        key: "copy",
        label: t("files.copyAction"),
        icon: <Copy />,
        hidden: !nc && !(canCopy(e) && e.type === "file"),
        onClick: () => setDialog({ kind: "move", entries: [e], mode: "copy" }),
      },
      {
        key: "toNextcloud",
        label: t("drives.toNextcloud"),
        icon: <CloudUpload />,
        hidden: nc || !ncConnected,
        onClick: () => setDialog({ kind: "move", entries: [e], mode: "toNextcloud" }),
      },
      {
        key: "download",
        label: e.type === "dir" ? t("files.downloadZip") : t("files.download"),
        icon: <Download />,
        hidden: !nc && e.type === "dir",
        onClick: () => downloadMany([e]),
      },
      {
        key: "fileInto",
        label: t("areas.fileInto"),
        icon: <Archive />,
        hidden: !nc || !paperlessConnected || !(kind === "pdf" || kind === "image" || isOffice),
        onClick: () => setDialog({ kind: "fileInto", entries: [e] }),
      },
      {
        key: "photos",
        label: t("photos.toPhotos"),
        icon: <ImageUp />,
        hidden: !nc || !immichConnected || !isMedia(e),
        onClick: () => setDialog({ kind: "photos", entries: [e] }),
      },
      {
        key: "paperless",
        label: t("documents.sendToPaperless"),
        icon: <FileInput />,
        hidden: !nc || !paperlessConnected || !(kind === "pdf" || kind === "image" || isOffice),
        onClick: () => sendFromNextcloud(e.path),
      },
      {
        key: "nextcloud",
        label: t("soon.openIn", { service: "Nextcloud" }),
        icon: <ExternalLink />,
        hidden: !nc || !e.fileId || !services.nextcloud.url,
        onClick: () =>
          window.open(
            e.type === "dir"
              ? `${services.nextcloud.url}/apps/files/?dir=${encodeURIComponent(e.path)}`
              : `${services.nextcloud.url}/f/${e.fileId}`,
            "_blank",
            "noopener",
          ),
      },
      { key: "delete", label: t("common.delete"), icon: <Trash2 />, danger: true, onClick: () => void remove(e) },
    ];
  };

  /** After saving: refresh the folder and show the result in the open viewer. */
  const onEdited = (saved: FileEntry, replaced: FileEntry | null) => {
    refresh(parentOf(saved.path));
    setViewer((v) => {
      if (!v) return v;
      if (replaced) return { ...v, items: v.items.map((x) => (x.path === replaced.path ? { ...saved, favorite: x.favorite } : x)) };
      const items = [...v.items];
      items.splice(v.index + 1, 0, saved);
      return { items, index: v.index + 1 };
    });
  };

  const elements = (
    <>
      {dialog?.kind === "fileInto" && (
        <AreaPicker
          name={dialog.entries.length === 1 ? dialog.entries[0].name : t("files.selectedCount", { n: dialog.entries.length })}
          onPick={(a) => dialog.entries.forEach((e) => fileIntoArea(e.path, { id: a.id, name: a.name, color: a.color }))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "photos" && (
        <PhotoTargetDialog
          name={dialog.entries.length === 1 ? dialog.entries[0].name : t("files.selectedCount", { n: dialog.entries.length })}
          onPick={(albumId) => dialog.entries.forEach((e) => toPhotos(e.path, albumId))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "context" && (
        <ContextMenu
          x={dialog.x}
          y={dialog.y}
          title={dialog.group ? t("files.selectedCount", { n: dialog.group.entries.length }) : undefined}
          actions={dialog.group ? bulkActions(dialog.group.entries, dialog.group.done, true) : menuActions(dialog.entry)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "menu" &&
        (dialog.group ? (
          <ActionSheet
            entry={dialog.entry}
            entries={dialog.group.entries}
            actions={bulkActions(dialog.group.entries, dialog.group.done, true)}
            onClose={() => setDialog(null)}
          />
        ) : (
          <ActionSheet entry={dialog.entry} actions={menuActions(dialog.entry)} onClose={() => setDialog(null)} />
        ))}
      {dialog?.kind === "openWith" && (
        <ActionSheet
          entry={dialog.entry}
          title={t("openWith.title")}
          actions={openWithOptions(dialog.entry, t, { onOpenOffice: openOffice, officeEnabled: services.office.enabled, nextcloudUrl: services.nextcloud.url }).map((o) => ({
            key: o.key,
            label: o.label,
            icon: o.icon,
            onClick: o.run ?? (() => open(dialog.entry, undefined, o.as)),
          }))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "rename" && (
        <NameDialog
          title={t("files.rename")}
          initial={dialog.entry.name}
          submitLabel={t("files.rename")}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const e = dialog.entry;
            const dir = parentOf(e.path);
            await api(`${fsBase(e.drive)}/move`, { body: { from: e.path, to: joinPath(dir, name) } });
            if (e.type === "dir") shortcuts.followMove(e.path, joinPath(dir, name), e.drive);
            refresh(dir);
          }}
        />
      )}
      {dialog?.kind === "mkdir" && (
        <NameDialog
          title={t("files.newFolder")}
          submitLabel={t("files.create")}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await api(`${fsBase(dialog.drive)}/mkdir`, { body: { path: dialog.dir, name } });
            refresh(dialog.dir);
          }}
        />
      )}
      {dialog?.kind === "newdoc" && (
        <NameDialog
          title={t(`office.new.${dialog.type}`)}
          initial={t(`office.defaultName.${dialog.type}`)}
          submitLabel={t("files.create")}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const entry = await api<FileEntry>("/office/new", { body: { dir: dialog.dir, name, type: dialog.type } });
            refresh(dialog.dir);
            openOffice(entry);
          }}
        />
      )}
      {dialog?.kind === "newtext" && (
        <NameDialog
          title={t("files.newText")}
          initial={t("files.newTextName")}
          submitLabel={t("files.create")}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const r = await fetch(`/api${fsBase(dialog.drive)}/upload?path=${encodeURIComponent(joinPath(dialog.dir, name))}&overwrite=0`, {
              method: "PUT",
              headers: { "x-intersphere": "1", "content-type": "application/octet-stream" },
              body: new Blob([""]),
            });
            if (r.status === 409) throw Object.assign(new Error("exists"), { code: "conflict" });
            if (!r.ok) throw new Error(t("error.generic"));
            const entry = (await r.json()) as FileEntry;
            refresh(dialog.dir);
            open(entry);
          }}
        />
      )}
      {dialog?.kind === "move" && (
        <MoveDialog
          entries={dialog.entries}
          mode={dialog.mode}
          onClose={() => setDialog(null)}
          onDone={(target) => {
            if (dialog.mode === "move") for (const e of dialog.entries) if (e.type === "dir") shortcuts.followMove(e.path, joinPath(target, e.name), e.drive);
            refresh(...new Set(dialog.entries.map((e) => parentOf(e.path))), target);
          }}
        />
      )}
      {dialog?.kind === "share" && <ShareDialog entry={dialog.entry} onClose={() => setDialog(null)} />}
      {viewer && (
        <Viewer
          items={viewer.items}
          index={viewer.index}
          onIndex={(index) => setViewer((v) => (v ? { ...v, index } : v))}
          onClose={() => setViewer(null)}
          openAs={viewer.as}
          officeEnabled={services.office.enabled}
          actions={{
            onFavorite: (e) => void toggleFavorite(e),
            onShare: (e) => setDialog({ kind: "share", entry: e }),
            onDetails: (e) => setDialog({ kind: "menu", entry: e }),
            onOpenOffice: openOffice,
            onEdit: (e) => setEditing(e),
            nextcloudUrl: services.nextcloud.url || undefined,
          }}
        />
      )}
      {editing && <FileImageEditor entry={editing} onClose={() => setEditing(null)} onSaved={onEdited} />}
    </>
  );

  return {
    open,
    openOffice,
    /** Item menu (sheet). With a group of several marked items that contains the entry it acts on all of them. */
    showMenu: (entry: FileEntry, group?: Group) => setDialog({ kind: "menu", entry, group: groupFor(entry, group) }),
    menuActions,
    /** Desktop: a small menu at the mouse pointer instead of the sheet. */
    showContextMenu: (entry: FileEntry, x: number, y: number, group?: Group) => setDialog({ kind: "context", entry, x, y, group: groupFor(entry, group) }),
    rename: (entry: FileEntry) => setDialog({ kind: "rename", entry }),
    bulkActions,
    removeMany,
    /** Moves items into a folder (drag and drop). Only within the same place (Nextcloud or one drive). */
    moveInto: async (entries: FileEntry[], target: string) => {
      const list = entries.filter((e) => e.path !== target && !target.startsWith(e.path + "/") && parentOf(e.path) !== target);
      for (const e of list) {
        try {
          await api(`${fsBase(e.drive)}/move`, { body: { from: e.path, to: joinPath(target, e.name) } });
          if (e.type === "dir") shortcuts.followMove(e.path, joinPath(target, e.name), e.drive);
        } catch (err) {
          alert(`${e.name}: ${(err as { code?: string }).code === "conflict" ? t("files.exists") : errorMessage(t, err)}`);
        }
      }
      refresh(...new Set(list.map((e) => parentOf(e.path))), target);
    },
    newFolder: (dir: string, drive?: string) => setDialog({ kind: "mkdir", dir, drive }),
    newDocument: (dir: string, type: "docx" | "xlsx" | "pptx") => setDialog({ kind: "newdoc", dir, type }),
    newTextFile: (dir: string, drive?: string) => setDialog({ kind: "newtext", dir, drive }),
    officeEnabled: services.office.enabled,
    share: (entry: FileEntry) => setDialog({ kind: "share", entry }),
    elements,
  };
}

function FileImageEditor({ entry, onClose, onSaved }: { entry: FileEntry; onClose: () => void; onSaved: (saved: FileEntry, replaced: FileEntry | null) => void }) {
  const { t } = useT();
  const type = editedType(entry.mime);
  const sameFormat = type === entry.mime || (type === "image/jpeg" && entry.mime === "image/jpg");
  const copy = copyName(editedName(entry.name, type), t("editor.copySuffix"));
  const options: SaveOption[] = [
    ...(sameFormat && canWrite(entry)
      ? [{ key: "overwrite", label: t("editor.save.overwrite"), hint: entry.drive ? t("editor.save.overwriteDrive") : t("editor.save.overwriteNc") }]
      : []),
    { key: "copy", label: t("editor.save.copy"), hint: t("editor.save.copyHint", { name: copy }) },
  ];
  return (
    <ImageEditor
      urls={fileSources(entry)}
      name={entry.name}
      mime={entry.mime}
      options={options}
      onClose={onClose}
      onSave={async (key, file) => {
        try {
          if (key === "overwrite") onSaved({ ...entry, ...(await overwriteFile(entry, file)) }, entry);
          else onSaved(await saveCopy(entry, file, copy), null);
        } catch (err) {
          throw new Error(errorMessage(t, err));
        }
      }}
    />
  );
}
