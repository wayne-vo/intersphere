import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Lock, LockOpen, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { download } from "@/lib/download";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { original } from "@/lib/photos";
import { Button, Field, Input, Modal, Notice, Spinner } from "@/components/ui";
import { CleanupPage } from "./Cleanup";
import { PagedGrid, useImmichConnected } from "./PhotosPage";

interface Status {
  supported: boolean;
  hasPin: boolean;
  needsPassword: boolean;
  email: string;
  until: number | null;
}

/** Immich's locked folder: opened per device with the Immich PIN, shut again after 15 minutes. */
export function LockedPage() {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const { connected } = useImmichConnected();
  const status = useQuery({
    queryKey: ["photos", "locked", "status"],
    queryFn: () => api<Status>("/photos/cleanup/locked/status"),
    enabled: connected,
    staleTime: 0,
    // Notices right away when the time is up.
    refetchInterval: (q) => (q.state.data?.until ? Math.min(60_000, Math.max(1000, q.state.data.until - Date.now() + 500)) : false),
  });
  const s = status.data;
  const open = !!s?.until;
  // Nothing of it stays in memory once it is shut.
  useEffect(() => {
    if (!s || open) return;
    qc.removeQueries({ queryKey: ["photos", "locked", "list"] });
    qc.removeQueries({ queryKey: ["photos", "asset"] });
  }, [s, open, qc]);

  const refresh = () => void qc.invalidateQueries({ queryKey: ["photos"] });
  const lock = useMutation({ mutationFn: () => api("/photos/cleanup/locked/lock", { method: "POST" }), onSettled: () => qc.invalidateQueries({ queryKey: ["photos", "locked", "status"] }) });
  const [ask, setAsk] = useState<{ ids: string[]; done?: () => void } | null>(null);
  const move = useMutation({
    mutationFn: ({ ids }: { ids: string[]; done?: () => void }) => api("/photos/cleanup/locked/remove", { body: { ids } }),
    onSuccess: (_, { done }) => (done ?? refresh)(),
    onError: refresh,
  });
  const del = useMutation({
    mutationFn: ({ ids }: { ids: string[]; done?: () => void }) => api("/photos/cleanup/locked/delete", { body: { ids } }),
    onSuccess: (_, { done }) => {
      (done ?? refresh)();
      setAsk(null);
    },
  });
  const close = () => {
    if (del.isPending) return;
    del.reset();
    setAsk(null);
  };
  const tool = "rounded-full p-2 hover:bg-white/10";

  return (
    <>
      <CleanupPage
        // A selection does not survive the folder being shut.
        key={open ? "open" : "shut"}
        title={t("photos.locked")}
        selectable={open}
        actions={(ids, done) => [
          { key: "out", label: t("photos.unlockAction"), icon: <LockOpen />, onClick: () => move.mutate({ ids, done }), busy: move.isPending },
          { key: "download", label: t("files.download"), icon: <Download />, onClick: () => download(ids.map((id) => ({ url: original(id) }))) },
          { key: "delete", label: t("photos.deleteForever"), icon: <Trash2 />, onClick: () => setAsk({ ids, done }), danger: true },
        ]}
        buttons={
          open && (
            <div className="mb-3 space-y-3 px-4 sm:px-0">
              {move.error && <Notice tone="danger">{errorMessage(t, move.error)}</Notice>}
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-52 flex-1 text-[13px] text-subtle">{t("photos.lockedHint")}</p>
                <Button size="sm" icon={<Lock className="size-3.5" />} loading={lock.isPending} onClick={() => lock.mutate()}>
                  {t("photos.lockNow")}
                </Button>
              </div>
            </div>
          )
        }
      >
        {status.error ? (
          <div className="px-4 sm:px-0">
            <Notice tone="danger">{errorMessage(t, status.error)}</Notice>
          </div>
        ) : !s ? (
          <Spinner className="mx-auto" />
        ) : !s.supported ? (
          <div className="px-4 sm:px-0">
            <Notice>{t("photos.lockedUnsupported")}</Notice>
          </div>
        ) : !open ? (
          <UnlockForm status={s} />
        ) : (
          <PagedGrid
            queryKey={["photos", "locked", "list"]}
            path="/photos/cleanup/locked"
            empty={t("photos.lockedEmpty")}
            phone
            viewerTools={(a) => (
              <>
                <button onClick={() => move.mutate({ ids: [a.id] })} disabled={move.isPending} className={tool} aria-label={t("photos.unlockAction")} title={t("photos.unlockAction")}>
                  <LockOpen className="size-5" />
                </button>
                <button onClick={() => setAsk({ ids: [a.id] })} className={tool} aria-label={t("photos.deleteForever")} title={t("photos.deleteForever")}>
                  <Trash2 className="size-5" />
                </button>
              </>
            )}
          />
        )}
      </CleanupPage>
      <Modal open={!!ask && open} onClose={close} title={t("photos.deleteForever")}>
        <p className="mb-5 text-[14.5px] text-muted">{t("photos.deleteForeverConfirm", { n: formatNumber(ask?.ids.length ?? 0, locale) })}</p>
        {del.error && <Notice tone="danger">{errorMessage(t, del.error)}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={del.isPending} onClick={() => ask && del.mutate(ask)}>
            {t("photos.deleteForever")}
          </Button>
        </div>
      </Modal>
    </>
  );
}

function UnlockForm({ status }: { status: Status }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const unlock = useMutation({
    mutationFn: () => api("/photos/cleanup/locked/unlock", { body: { pin, password: password || undefined, create: !status.hasPin || undefined } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["photos", "locked", "status"] }),
    onError: (err) => {
      if (err instanceof ApiError && err.code !== "immich_password") {
        setPin("");
        setPassword("");
      }
      // The password may have been accepted already, or be needed again.
      void qc.invalidateQueries({ queryKey: ["photos", "locked", "status"] });
    },
  });
  return (
    <form
      className="mx-auto mt-6 max-w-sm space-y-4 px-4"
      onSubmit={(e) => {
        e.preventDefault();
        unlock.mutate();
      }}
    >
      <Lock className="mx-auto size-10 text-subtle" />
      <p className="text-center text-[14.5px] text-muted">{t(status.hasPin ? "photos.pinEnter" : "photos.pinCreate")}</p>
      {status.needsPassword && (
        <Field label={t("photos.lockedPassword", { email: status.email })} hint={t("photos.lockedPasswordHint")}>
          {(id) => <Input id={id} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
      )}
      <Field label={t("photos.pin")}>
        {(id) => (
          <Input
            id={id}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            autoFocus={!status.needsPassword}
            className="text-center tracking-[0.5em]"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          />
        )}
      </Field>
      {unlock.error && <Notice tone="danger">{errorMessage(t, unlock.error)}</Notice>}
      <Button type="submit" variant="primary" className="w-full" loading={unlock.isPending} disabled={pin.length !== 6 || (status.needsPassword && !password)}>
        {t("photos.unlock")}
      </Button>
    </form>
  );
}
