import { useCallback, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, Download, RotateCcw, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { download } from "@/lib/download";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { original } from "@/lib/photos";
import { Button, Modal, Notice, Spinner } from "@/components/ui";
import { PhotoFrame } from "@/components/photos/Frame";
import { BarSelectButton, PhotoDock, PhotoTopBar } from "@/components/photos/PhoneChrome";
import { PhotoSelectionProvider, type SelectionAction } from "@/components/photos/Selection";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { PagedGrid, useBack, useImmichConnected } from "./PhotosPage";

/** Immich's trash, archive and locked folder, in the same frame as every other photo page. Always newest first. */
export function CleanupPage({
  title,
  subtitle,
  buttons,
  actions,
  selectable = true,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  buttons?: ReactNode;
  actions: (ids: string[], done: () => void) => SelectionAction[];
  selectable?: boolean;
  children: ReactNode;
}) {
  const { t } = useT();
  const { isLoading, connected } = useImmichConnected();
  const back = useBack("/photos");
  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;
  return (
    <PhotoSelectionProvider actions={actions}>
      <div className="-mx-4 sm:mx-0">
        <PhotoTopBar back={{ label: t("nav.photos"), onClick: back }} title={title} subtitle={subtitle} actions={selectable && <BarSelectButton />} />
        <PhotoFrame footer={<PhotoDock />}>
          {buttons}
          {children}
        </PhotoFrame>
      </div>
    </PhotoSelectionProvider>
  );
}

type Ask = { kind: "delete"; ids: string[]; done?: () => void } | { kind: "empty" } | { kind: "restoreAll" };

export function TrashPage() {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const refresh = useCallback(() => void qc.invalidateQueries({ queryKey: ["photos"] }), [qc]);
  const { connected } = useImmichConnected();
  const info = useQuery({ queryKey: ["photos", "trash", "info"], queryFn: () => api<{ count: number; days: number | null }>("/photos/cleanup/trash/info"), enabled: connected });
  const [ask, setAsk] = useState<Ask | null>(null);
  const restore = useMutation({
    mutationFn: ({ ids }: { ids: string[]; done?: () => void }) => api("/photos/cleanup/trash/restore", { body: { ids } }),
    onSuccess: (_, { done }) => (done ?? refresh)(),
  });
  const confirmed = useMutation({
    mutationFn: (a: Ask) =>
      a.kind === "delete" ? api("/photos/cleanup/trash/delete", { body: { ids: a.ids } }) : api(`/photos/cleanup/trash/${a.kind === "empty" ? "empty" : "restore-all"}`, { method: "POST" }),
    onSuccess: (_, a) => {
      if (a.kind === "delete" && a.done) a.done();
      else refresh();
      setAsk(null);
    },
  });
  const close = useCallback(() => {
    if (confirmed.isPending) return;
    confirmed.reset();
    setAsk(null);
  }, [confirmed]);
  const count = info.data?.count ?? 0;
  const tool = "rounded-full p-2 hover:bg-white/10";

  return (
    <>
      <CleanupPage
        title={t("photos.trash")}
        subtitle={info.data ? t("photos.items", { n: formatNumber(count, locale) }) : undefined}
        actions={(ids, done) => [
          { key: "restore", label: t("photos.restore"), icon: <RotateCcw />, onClick: () => restore.mutate({ ids, done }), busy: restore.isPending },
          { key: "download", label: t("files.download"), icon: <Download />, onClick: () => download(ids.map((id) => ({ url: original(id) }))) },
          { key: "delete", label: t("photos.deleteForever"), icon: <Trash2 />, onClick: () => setAsk({ kind: "delete", ids, done }), danger: true },
        ]}
        buttons={
          <div className="mb-3 space-y-3 px-4 sm:px-0">
            {restore.error && <Notice tone="danger">{errorMessage(t, restore.error)}</Notice>}
            {count > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {!!info.data?.days && <p className="min-w-52 flex-1 text-[13px] text-subtle">{t("photos.trashHint", { n: info.data.days })}</p>}
                <Button size="sm" icon={<RotateCcw className="size-3.5" />} onClick={() => setAsk({ kind: "restoreAll" })}>
                  {t("photos.restoreAll")}
                </Button>
                <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setAsk({ kind: "empty" })}>
                  {t("photos.emptyTrash")}
                </Button>
              </div>
            )}
          </div>
        }
      >
        <PagedGrid
          queryKey={["photos", "trash", "list"]}
          path="/photos/cleanup/trash"
          empty={t("photos.trashEmpty")}
          phone
          viewerTools={(a) => (
            <>
              <button onClick={() => restore.mutate({ ids: [a.id] })} disabled={restore.isPending} className={tool} aria-label={t("photos.restore")} title={t("photos.restore")}>
                <RotateCcw className="size-5" />
              </button>
              <button onClick={() => setAsk({ kind: "delete", ids: [a.id] })} className={tool} aria-label={t("photos.deleteForever")} title={t("photos.deleteForever")}>
                <Trash2 className="size-5" />
              </button>
            </>
          )}
        />
      </CleanupPage>
      <Modal open={!!ask} onClose={close} title={t(ask?.kind === "restoreAll" ? "photos.restoreAll" : ask?.kind === "empty" ? "photos.emptyTrash" : "photos.deleteForever")}>
        <p className="mb-5 text-[14.5px] text-muted">
          {ask?.kind === "restoreAll"
            ? t("photos.restoreAllConfirm", { n: formatNumber(count, locale) })
            : t("photos.deleteForeverConfirm", { n: formatNumber(ask?.kind === "delete" ? ask.ids.length : count, locale) })}
        </p>
        {confirmed.error && <Notice tone="danger">{errorMessage(t, confirmed.error)}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button variant={ask?.kind === "restoreAll" ? "primary" : "danger"} loading={confirmed.isPending} onClick={() => ask && confirmed.mutate(ask)}>
            {t(ask?.kind === "restoreAll" ? "photos.restoreAll" : "photos.deleteForever")}
          </Button>
        </div>
      </Modal>
    </>
  );
}

export function ArchivePage() {
  const { t } = useT();
  const back = useMutation({
    mutationFn: ({ ids }: { ids: string[]; done: () => void }) => api("/photos/cleanup/archive", { method: "PUT", body: { ids, archived: false } }),
    onSuccess: (_, { done }) => done(),
  });
  const trash = useMutation({
    mutationFn: ({ ids }: { ids: string[]; done: () => void }) => api("/photos/assets/trash", { body: { ids } }),
    onSuccess: (_, { done }) => done(),
  });
  const error = back.error ?? trash.error;
  return (
    <CleanupPage
      title={t("photos.archive")}
      actions={(ids, done) => [
        { key: "back", label: t("photos.unarchive"), icon: <ArchiveRestore />, onClick: () => back.mutate({ ids, done }), busy: back.isPending },
        { key: "download", label: t("files.download"), icon: <Download />, onClick: () => download(ids.map((id) => ({ url: original(id) }))) },
        { key: "delete", label: t("common.delete"), icon: <Trash2 />, onClick: () => trash.mutate({ ids, done }), busy: trash.isPending, danger: true },
      ]}
      buttons={
        <div className="mb-3 space-y-3 px-4 sm:px-0">
          {error && <Notice tone="danger">{errorMessage(t, error)}</Notice>}
          <p className="text-[13px] text-subtle">{t("photos.archiveHint")}</p>
        </div>
      }
    >
      <PagedGrid queryKey={["photos", "archive"]} path="/photos/cleanup/archive" empty={t("photos.archiveEmpty")} phone />
    </CleanupPage>
  );
}
