import { useCallback, useState, type ReactNode } from "react";
import { ChevronRight, Folder, Tag } from "lucide-react";
import { useConnections } from "@/lib/api";
import { useAreas, isLight } from "@/lib/areas";
import { useAlbums } from "@/lib/photos";
import { useT } from "@/lib/i18n";
import { ServiceIcon } from "@/components/ServiceIcon";
import { Modal } from "@/components/ui";
import { useUploads } from "./Uploads";
import { usePaperlessUpload } from "@/components/documents/PaperlessUploads";

/** Where an upload goes when the user keeps the current place. */
export interface UploadHere {
  dir: string;
  drive?: string;
  /** Shown on the first option, e.g. the folder name. */
  label: string;
}

const isMedia = (f: File) => /^(image|video)\//.test(f.type) || /\.(heic|heif|dng|cr2|cr3|nef|arw|raf|orf|rw2|mov|mp4|m4v)$/i.test(f.name);

/**
 * "Wohin damit?": the + button asks where picked files go – here into the folder,
 * to Paperless (optionally with an area's tag) or to Immich (optionally into an album).
 * Nothing is decided automatically; the user picks.
 */
export function useUploadTarget() {
  const [pending, setPending] = useState<{ files: File[]; here: UploadHere } | null>(null);
  const ask = useCallback((files: File[], here: UploadHere) => {
    if (files.length) setPending({ files, here });
  }, []);
  const element = pending ? <UploadTargetDialog files={pending.files} here={pending.here} onClose={() => setPending(null)} /> : null;
  return { ask, element };
}

function UploadTargetDialog({ files, here, onClose }: { files: File[]; here: UploadHere; onClose: () => void }) {
  const { t } = useT();
  const { upload, uploadPhotos } = useUploads();
  const { send } = usePaperlessUpload();
  const conns = useConnections();
  const connected = (s: string) => !!conns.data?.find((c) => c.service === s && c.enabled && c.connected);
  const pl = connected("paperless");
  const im = connected("immich");
  const allMedia = files.every(isMedia);
  const areas = useAreas();
  const tagged = (areas.data ?? []).filter((a) => a.paperlessTag);
  const albums = useAlbums(im && allMedia);
  const [album, setAlbum] = useState("");

  const what = files.length === 1 ? files[0].name : t("upload.target.count", { n: files.length });
  const done = (fn: () => void) => () => (fn(), onClose());

  return (
    <Modal open onClose={onClose} title={t("upload.target.title")}>
      <p className="-mt-2 mb-4 truncate text-[13px] text-muted">{what}</p>
      <div className="space-y-2.5">
        <Option
          icon={<ServiceIcon service="nextcloud" />}
          title={t("upload.target.here")}
          subtitle={
            <span className="inline-flex min-w-0 items-center gap-1">
              <Folder className="size-3.5 shrink-0" />
              <span className="truncate">{here.label}</span>
            </span>
          }
          onClick={done(() => upload(files, here.dir, here.drive))}
        />

        {pl && (
          <div className="rounded-2xl border border-line bg-surface">
            <Option bare icon={<ServiceIcon service="paperless" />} title={t("upload.target.paperless")} subtitle={t("upload.target.paperlessHint")} onClick={done(() => send(files))} />
            {tagged.length > 0 && (
              <div className="border-t border-line px-3 pt-2.5 pb-3">
                <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-muted">
                  <Tag className="size-3.5" />
                  {t("upload.target.intoArea")}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {tagged.map((a) => (
                    <button
                      key={a.id}
                      onClick={done(() => send(files, a.paperlessTag))}
                      className="rounded-full px-3 py-1.5 text-[13px] font-semibold transition hover:brightness-95 active:scale-95"
                      style={{ background: a.color, color: isLight(a.color) ? "#111" : "#fff" }}
                    >
                      {a.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {im && allMedia && (
          <div className="rounded-2xl border border-line bg-surface">
            <Option bare icon={<ServiceIcon service="immich" />} title={t("upload.target.photos")} subtitle={t("upload.target.photosHint")} onClick={done(() => uploadPhotos(files, album || undefined))} />
            {(albums.data?.length ?? 0) > 0 && (
              <div className="border-t border-line px-3 pt-2.5 pb-3">
                <select
                  value={album}
                  onChange={(e) => setAlbum(e.target.value)}
                  aria-label={t("areas.album")}
                  className="h-10 w-full rounded-xl border border-line bg-surface-2 px-3 text-[14px] text-fg outline-none focus:border-accent"
                >
                  <option value="">{t("photos.noAlbum")}</option>
                  {albums.data!.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}
        {im && !allMedia && <p className="px-1 text-[12px] text-subtle">{t("upload.target.photosOnlyMedia")}</p>}
      </div>
    </Modal>
  );
}

function Option({ icon, title, subtitle, onClick, bare }: { icon: ReactNode; title: string; subtitle: ReactNode; onClick: () => void; bare?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={
        bare
          ? "flex w-full items-center gap-3 rounded-2xl p-3 text-left transition hover:bg-surface-2 active:scale-[0.99]"
          : "flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-3 text-left transition hover:bg-surface-2 active:scale-[0.99]"
      }
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block truncate text-[12px] text-muted">{subtitle}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-subtle" />
    </button>
  );
}
