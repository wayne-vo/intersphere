import { dateText } from "@/lib/intl";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, EyeOff, FileText, Maximize2, ScanText } from "lucide-react";
import { api, useConnections } from "@/lib/api";
import { useAreas, isLight } from "@/lib/areas";
import { errorMessage, useT } from "@/lib/i18n";
import { thumb, type Asset } from "@/lib/photos";
import { usePaperlessUpload } from "@/components/documents/PaperlessUploads";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { serviceColor } from "@/components/ServiceIcon";
import { Button, Card, Modal, Notice, Spinner, Toggle, cn } from "@/components/ui";
import { ComingSoonPage } from "@/pages/ComingSoon";

/**
 * Photos in Immich that look like paper (receipts, letters, forms, screenshots of text).
 * The user checks them and sends them to Paperless – the photo then leaves the timeline
 * (Immich trash) once Paperless has the document – or marks them as "not a document".
 */
export function DocumentPhotosPage() {
  const { data, isLoading } = useConnections();
  const has = (s: string) => !!data?.find((c) => c.service === s && c.connected);
  if (isLoading) return <Spinner />;
  if (!has("immich")) return <ComingSoonPage service="immich" />;
  if (!has("paperless")) return <ComingSoonPage service="paperless" />;
  return <Inner />;
}

function Inner() {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["photos", "document-candidates"], queryFn: () => api<{ items: Asset[] }>("/photos/document-candidates"), staleTime: 5 * 60_000 });
  const [gone, setGone] = useState<Set<string>>(new Set());
  const items = useMemo(() => (q.data?.items ?? []).filter((a) => !gone.has(a.id)), [q.data, gone]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewer, setViewer] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const { photoToPaperless } = usePaperlessUpload();

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const drop = (ids: string[]) => {
    setGone((g) => new Set([...g, ...ids]));
    setSelected(new Set());
  };
  const dismiss = useMutation({
    mutationFn: (ids: string[]) => api("/photos/document-candidates/dismiss", { body: { ids } }),
    onSuccess: (_, ids) => drop(ids),
  });
  const ids = [...selected];

  return (
    <div>
      <Link to="/photos" className="mb-2 inline-flex items-center gap-1 text-[14px] font-semibold text-accent">
        <ChevronLeft className="size-4" />
        {t("nav.photos")}
      </Link>
      <div className="mb-5 animate-fade-up">
        <div className="mb-3 h-1 w-7 rounded-full" style={{ background: serviceColor.immich }} />
        <h1 className="font-display text-[30px] leading-tight font-extrabold tracking-tight md:text-[38px]">{t("docPhotos.title")}</h1>
        <p className="mt-1 max-w-2xl text-[14px] text-muted">{t("docPhotos.intro")}</p>
      </div>

      {q.isError ? (
        <Notice tone="danger">{errorMessage(t, q.error)}</Notice>
      ) : q.isLoading ? (
        <div className="flex items-center gap-3 text-[14px] text-muted">
          <Spinner />
          {t("docPhotos.searching")}
        </div>
      ) : items.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 px-6 py-14 text-center text-[14.5px] text-muted">
          <ScanText className="size-8 text-subtle" />
          {t("docPhotos.none")}
        </Card>
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="text-[13.5px] text-muted">{t("docPhotos.found", { n: items.length })}</span>
            <button
              onClick={() => setSelected(selected.size === items.length ? new Set() : new Set(items.map((a) => a.id)))}
              className="text-[13.5px] font-semibold text-accent"
            >
              {selected.size === items.length ? t("docPhotos.selectNone") : t("docPhotos.selectAll")}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 2xl:grid-cols-8">
            {items.map((a, i) => {
              const on = selected.has(a.id);
              return (
                <div key={a.id} className="group relative">
                  <button
                    onClick={() => toggle(a.id)}
                    className={cn("block aspect-square w-full overflow-hidden rounded-xl bg-surface-2 transition", on && "ring-3 ring-accent ring-offset-2 ring-offset-bg")}
                    aria-pressed={on}
                  >
                    <img src={thumb(a.id)} alt="" loading={i < 24 ? "eager" : "lazy"} className={cn("size-full object-cover transition", on && "scale-[0.94] rounded-lg")} />
                  </button>
                  <span
                    className={cn(
                      "pointer-events-none absolute top-1.5 left-1.5 flex size-6 items-center justify-center rounded-full border-2 shadow",
                      on ? "border-accent bg-accent text-white" : "border-white bg-black/25",
                    )}
                  >
                    {on && <Check className="size-3.5" strokeWidth={3} />}
                  </span>
                  <button
                    onClick={() => setViewer(i)}
                    className="absolute right-1.5 bottom-1.5 rounded-full bg-black/45 p-1.5 text-white opacity-90 hover:bg-black/60 md:opacity-0 md:group-hover:opacity-100 [@media(hover:none)]:opacity-90"
                    aria-label={t("docPhotos.enlarge")}
                    title={t("docPhotos.enlarge")}
                  >
                    <Maximize2 className="size-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="h-36" aria-hidden />
        </>
      )}

      {selected.size > 0 && (
        <div className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-30 mx-auto max-w-xl rounded-3xl border border-line glass p-3 shadow-float animate-fade-up md:bottom-6">
          <div className="mb-2 text-center text-[13px] font-semibold">{t("files.selectedCount", { n: selected.size })}</div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="primary" icon={<FileText className="size-4" />} onClick={() => setSending(true)}>
              {t("docPhotos.send")}
            </Button>
            <Button icon={<EyeOff className="size-4" />} loading={dismiss.isPending} onClick={() => dismiss.mutate(ids)}>
              {t("docPhotos.notDocument")}
            </Button>
          </div>
        </div>
      )}

      {sending && (
        <SendDialog
          count={ids.length}
          onClose={() => setSending(false)}
          onSend={(tag, trash) => {
            for (const id of ids) {
              const a = items.find((x) => x.id === id);
              const date = a ? dateText(new Date(a.createdAt), locale, { day: "numeric", month: "short", year: "numeric" }) : "";
              photoToPaperless({ id, name: t("docPhotos.jobName", { date }) }, { tag, trash });
            }
            drop(ids);
            setSending(false);
            void qc.invalidateQueries({ queryKey: ["paperless"] });
          }}
        />
      )}
      {viewer !== null && items[viewer] && <PhotoViewer assets={items} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </div>
  );
}

function SendDialog({ count, onClose, onSend }: { count: number; onClose: () => void; onSend: (tag: number | null, trash: boolean) => void }) {
  const { t } = useT();
  const areas = useAreas();
  const tagged = (areas.data ?? []).filter((a) => a.paperlessTag);
  const [tag, setTag] = useState<number | null>(null);
  const [trash, setTrash] = useState(true);
  return (
    <Modal open onClose={onClose} title={t("docPhotos.send")}>
      <div className="space-y-4">
        <p className="text-[14px] text-muted">{t("docPhotos.sendCount", { n: count })}</p>
        {tagged.length > 0 && (
          <div>
            <div className="mb-2 text-[13px] font-medium text-muted">{t("upload.target.intoArea")}</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setTag(null)}
                className={cn("rounded-full border px-3 py-1.5 text-[13px] font-semibold", tag === null ? "border-fg bg-fg text-bg" : "border-line text-muted")}
              >
                {t("docPhotos.noArea")}
              </button>
              {tagged.map((a) => (
                <button
                  key={a.id}
                  onClick={() => setTag(a.paperlessTag)}
                  className={cn("rounded-full px-3 py-1.5 text-[13px] font-semibold transition", tag === a.paperlessTag ? "ring-2 ring-fg ring-offset-2 ring-offset-surface" : "opacity-80")}
                  style={{ background: a.color, color: isLight(a.color) ? "#111" : "#fff" }}
                >
                  {a.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <div>
          <Toggle checked={trash} onChange={setTrash} label={t("docPhotos.trash")} />
          <p className="mt-1 text-[12.5px] text-subtle">{t("docPhotos.trashHint")}</p>
        </div>
        <Button variant="primary" size="lg" className="w-full" onClick={() => onSend(tag, trash)}>
          {t("docPhotos.sendNow")}
        </Button>
      </div>
    </Modal>
  );
}
