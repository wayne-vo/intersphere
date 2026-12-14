import { useCallback, useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, Copy, Download, ExternalLink, FileInput, FolderInput, PencilLine, Share2, Star, Trash2, Eye } from "lucide-react";
import { api, useConnections, useMe } from "@/lib/api";
import { usePaperlessUpload } from "@/components/documents/PaperlessUploads";
import { downloadUrl, fileKind, folderRoute, joinPath, OFFICE_KINDS, parentOf, zipUrl, type FileEntry } from "@/lib/files";
import { errorMessage, useT } from "@/lib/i18n";
import { ActionSheet, MoveDialog, NameDialog, ShareDialog } from "./Dialogs";
import { Viewer } from "./Viewer";
import { AreaPicker } from "@/components/areas/AreaPicker";

type Dialog =
  | { kind: "menu"; entry: FileEntry }
  | { kind: "rename"; entry: FileEntry }
  | { kind: "move"; entry: FileEntry; mode: "move" | "copy" }
  | { kind: "share"; entry: FileEntry }
  | { kind: "fileInto"; entry: FileEntry }
  | { kind: "mkdir"; dir: string }
  | { kind: "newdoc"; dir: string; type: "docx" | "xlsx" | "pptx" }
  | null;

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
  const { sendFromNextcloud, fileIntoArea } = usePaperlessUpload();
  const [viewer, setViewer] = useState<{ items: FileEntry[]; index: number } | null>(null);

  const refresh = useCallback(
    (...dirs: string[]) => {
      for (const d of dirs) void qc.invalidateQueries({ queryKey: ["files", "folder", d] });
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
    (e: FileEntry, siblings?: FileEntry[]) => {
      if (e.type === "dir") return navigate(folderRoute(e.path));
      if (OFFICE_KINDS.includes(fileKind(e)) && services.office.enabled) return openOffice(e);
      const list = (siblings ?? [e]).filter((s) => s.type === "file");
      const index = Math.max(0, list.findIndex((s) => s.path === e.path));
      setViewer({ items: list, index });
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

  const remove = useCallback(
    async (e: FileEntry) => {
      if (!confirm(t("files.deleteConfirm", { name: e.name }))) return;
      try {
        await api("/files/delete", { body: { paths: [e.path] } });
        setViewer((v) => {
          if (!v) return v;
          const items = v.items.filter((x) => x.path !== e.path);
          return items.length ? { items, index: Math.min(v.index, items.length - 1) } : null;
        });
      } catch (err) {
        alert(errorMessage(t, err));
      } finally {
        refresh(parentOf(e.path));
        void qc.invalidateQueries({ queryKey: ["files", "trash"] });
      }
    },
    [qc, refresh, t],
  );

  const menuActions = (e: FileEntry) => {
    const kind = fileKind(e);
    const isOffice = OFFICE_KINDS.includes(kind);
    return [
      { key: "open", label: t("common.open"), icon: <Eye />, onClick: () => (isOffice ? openOffice(e) : open(e)) },
      { key: "share", label: t("files.share"), icon: <Share2 />, onClick: () => setDialog({ kind: "share", entry: e }) },
      {
        key: "fav",
        label: e.favorite ? t("files.unfavorite") : t("files.favorite"),
        icon: <Star />,
        onClick: () => void toggleFavorite(e),
      },
      { key: "rename", label: t("files.rename"), icon: <PencilLine />, onClick: () => setDialog({ kind: "rename", entry: e }) },
      { key: "move", label: t("files.move"), icon: <FolderInput />, onClick: () => setDialog({ kind: "move", entry: e, mode: "move" }) },
      { key: "copy", label: t("files.copyAction"), icon: <Copy />, onClick: () => setDialog({ kind: "move", entry: e, mode: "copy" }) },
      {
        key: "download",
        label: e.type === "dir" ? t("files.downloadZip") : t("files.download"),
        icon: <Download />,
        onClick: () => {
          window.location.href = e.type === "dir" ? zipUrl(e.path) : downloadUrl(e.path);
        },
      },
      {
        key: "fileInto",
        label: t("areas.fileInto"),
        icon: <Archive />,
        hidden: !paperlessConnected || !(kind === "pdf" || kind === "image" || isOffice),
        onClick: () => setDialog({ kind: "fileInto", entry: e }),
      },
      {
        key: "paperless",
        label: t("documents.sendToPaperless"),
        icon: <FileInput />,
        hidden: !paperlessConnected || !(kind === "pdf" || kind === "image" || isOffice),
        onClick: () => sendFromNextcloud(e.path),
      },
      {
        key: "nextcloud",
        label: t("soon.openIn", { service: "Nextcloud" }),
        icon: <ExternalLink />,
        hidden: !e.fileId || !services.nextcloud.url,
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

  const elements = (
    <>
      {dialog?.kind === "fileInto" && (
        <AreaPicker
          name={dialog.entry.name}
          onPick={(a) => fileIntoArea(dialog.entry.path, { id: a.id, name: a.name, color: a.color })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "menu" && <ActionSheet entry={dialog.entry} actions={menuActions(dialog.entry)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "rename" && (
        <NameDialog
          title={t("files.rename")}
          initial={dialog.entry.name}
          submitLabel={t("files.rename")}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const e = dialog.entry;
            const dir = parentOf(e.path);
            await api("/files/move", { body: { from: e.path, to: joinPath(dir, name) } });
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
            await api("/files/mkdir", { body: { path: dialog.dir, name } });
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
      {dialog?.kind === "move" && (
        <MoveDialog
          entries={[dialog.entry]}
          mode={dialog.mode}
          onClose={() => setDialog(null)}
          onDone={(target) => refresh(parentOf(dialog.entry.path), target)}
        />
      )}
      {dialog?.kind === "share" && <ShareDialog entry={dialog.entry} onClose={() => setDialog(null)} />}
      {viewer && (
        <Viewer
          items={viewer.items}
          index={viewer.index}
          onIndex={(index) => setViewer((v) => (v ? { ...v, index } : v))}
          onClose={() => setViewer(null)}
          actions={{
            onFavorite: (e) => void toggleFavorite(e),
            onShare: (e) => setDialog({ kind: "share", entry: e }),
            onDetails: (e) => setDialog({ kind: "menu", entry: e }),
            onOpenOffice: openOffice,
          }}
        />
      )}
    </>
  );

  return {
    open,
    openOffice,
    showMenu: (entry: FileEntry) => setDialog({ kind: "menu", entry }),
    newFolder: (dir: string) => setDialog({ kind: "mkdir", dir }),
    newDocument: (dir: string, type: "docx" | "xlsx" | "pptx") => setDialog({ kind: "newdoc", dir, type }),
    officeEnabled: services.office.enabled,
    share: (entry: FileEntry) => setDialog({ kind: "share", entry }),
    elements,
  };
}
