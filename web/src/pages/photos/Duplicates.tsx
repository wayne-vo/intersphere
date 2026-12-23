import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Expand, Sparkles, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { formatBytes, formatNumber } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { dateText } from "@/lib/intl";
import { thumb, type Asset } from "@/lib/photos";
import { Button, Card, Modal, Notice, Spinner, cn } from "@/components/ui";
import { PhotoFrame } from "@/components/photos/Frame";
import { PhotoDock, PhotoTopBar } from "@/components/photos/PhoneChrome";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { useBack, useImmichConnected } from "./PhotosPage";

/**
 * Duplicates found by Immich, one group at a time: the photos side by side with what tells them apart.
 * Immich's suggestion is preselected; tapping a photo switches it between keep and trash.
 */

interface Duplicate extends Asset {
  fileName: string;
  size: number;
  width: number;
  height: number;
  camera: string | null;
  place: string | null;
}
interface Group {
  id: string;
  best: string;
  assets: Duplicate[];
}
type Resolution = { id: string; keep: string[]; trash: string[] };

const KEY = ["photos", "duplicates"] as const;
const BATCH = 50;

const suggestion = (g: Group): Resolution => ({ id: g.id, keep: [g.best], trash: g.assets.filter((a) => a.id !== g.best).map((a) => a.id) });

export function DuplicatesPage() {
  const { t, locale } = useT();
  const { isLoading, connected } = useImmichConnected();
  const back = useBack("/photos");
  const qc = useQueryClient();
  const groups = useQuery({ queryKey: KEY, queryFn: () => api<Group[]>("/photos/cleanup/duplicates"), enabled: connected, staleTime: 5 * 60_000 });
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(0);
  const [askAll, setAskAll] = useState(false);
  const list = groups.data ?? [];
  const at = Math.min(index, Math.max(0, list.length - 1));
  const group = list[at] as Group | undefined;

  const resolve = useMutation({
    mutationFn: async (all: Resolution[]) => {
      setFailed(0);
      for (let i = 0; i < all.length; i += BATCH) {
        const part = all.slice(i, i + BATCH);
        const res = await api<{ failed: string[] }>("/photos/cleanup/duplicates", { body: { groups: part } });
        // Done groups leave the list at once; if a later batch fails, the rest is still there.
        const gone = new Set(part.map((g) => g.id).filter((id) => !res.failed.includes(id)));
        qc.setQueryData<Group[]>(KEY, (old) => old?.filter((g) => !gone.has(g.id)));
        setFailed((n) => n + res.failed.length);
      }
    },
    onSuccess: () => setAskAll(false),
    // Every photo list may have lost photos; the duplicates themselves are up to date already.
    onSettled: () => void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "photos" && q.queryKey[1] !== "duplicates" }),
  });
  const step = useCallback((d: number) => setIndex(Math.max(0, Math.min(list.length - 1, at + d))), [at, list.length]);
  const closeAsk = useCallback(() => !resolve.isPending && setAskAll(false), [resolve.isPending]);

  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;
  const extra = list.reduce((n, g) => n + g.assets.length - 1, 0);
  const saved = list.reduce((n, g) => n + g.assets.reduce((s, a) => s + (a.id === g.best ? 0 : a.size), 0), 0);

  return (
    <div className="-mx-4 sm:mx-0">
      <PhotoTopBar
        back={{ label: t("nav.photos"), onClick: back }}
        title={t("photos.duplicates")}
        subtitle={list.length ? t("photos.dup.position", { i: formatNumber(at + 1, locale), n: formatNumber(list.length, locale) }) : undefined}
        actions={
          list.length > 1 && (
            <>
              <RoundButton label={t("photos.dup.prev")} onClick={() => step(-1)} disabled={at === 0}>
                <ChevronLeft />
              </RoundButton>
              <RoundButton label={t("photos.dup.next")} onClick={() => step(1)} disabled={at >= list.length - 1}>
                <ChevronRight />
              </RoundButton>
            </>
          )
        }
      />
      <PhotoFrame footer={<PhotoDock />}>
        <div className="space-y-3 px-4 pb-2 sm:px-0">
          {(groups.error || resolve.error) && <Notice tone="danger">{errorMessage(t, groups.error ?? resolve.error)}</Notice>}
          {failed > 0 && <Notice tone="danger">{t("photos.dup.failed", { n: failed })}</Notice>}
          {groups.isLoading ? (
            <Spinner className="mx-auto my-16" />
          ) : group ? (
            <>
              <Compare key={group.id} group={group} busy={resolve.isPending} onResolve={(r) => resolve.mutate([r])} onStep={step} paused={askAll} />
              {list.length > 1 && (
                <Card className="flex flex-wrap items-center gap-3 p-4">
                  <p className="min-w-52 flex-1 text-[13.5px] text-muted">
                    {t("photos.dup.allHint", { groups: formatNumber(list.length, locale), n: formatNumber(extra, locale), size: formatBytes(saved, locale) })}
                  </p>
                  <Button size="sm" icon={<Sparkles className="size-3.5" />} onClick={() => setAskAll(true)}>
                    {t("photos.dup.all")}
                  </Button>
                </Card>
              )}
            </>
          ) : (
            groups.data && (
              <Card className="flex flex-col items-center gap-3 px-6 py-14 text-center text-[14.5px] text-muted">
                <CheckCircle2 className="size-12 text-success" strokeWidth={1.6} />
                {t("photos.dup.none")}
                <Link to="/photos/trash" className="font-semibold text-accent">
                  {t("photos.trash")}
                </Link>
              </Card>
            )
          )}
        </div>
      </PhotoFrame>
      <Modal open={askAll} onClose={closeAsk} title={t("photos.dup.all")}>
        <p className="mb-5 text-[14.5px] text-muted">{t("photos.dup.allConfirm", { groups: formatNumber(list.length, locale), n: formatNumber(extra, locale) })}</p>
        {resolve.error && <Notice tone="danger">{errorMessage(t, resolve.error)}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={closeAsk}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={resolve.isPending} onClick={() => resolve.mutate(list.map(suggestion))}>
            {t("photos.dup.trashN", { n: formatNumber(extra, locale) })}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function RoundButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled: boolean; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex size-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-fg disabled:opacity-35 [&>svg]:size-[18px]"
    >
      {children}
    </button>
  );
}

function Compare({ group, busy, paused, onResolve, onStep }: { group: Group; busy: boolean; paused: boolean; onResolve: (r: Resolution) => void; onStep: (d: number) => void }) {
  const { t, locale } = useT();
  const { assets, best } = group;
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set([best]));
  const [viewer, setViewer] = useState<number | null>(null);
  const trash = assets.filter((a) => !keep.has(a.id));
  const toggle = (id: string) =>
    setKeep((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  useEffect(() => {
    if (viewer !== null || paused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === "ArrowLeft") onStep(-1);
      else if (e.key === "ArrowRight") onStep(1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [viewer, paused, onStep]);

  const most = (pick: (a: Duplicate) => number) => {
    const max = Math.max(...assets.map(pick));
    // Only worth pointing out when they differ.
    return (a: Duplicate) => pick(a) === max && assets.some((x) => pick(x) !== max);
  };
  const biggest = most((a) => a.size);
  const sharpest = most((a) => a.width * a.height);

  return (
    <>
      <div className={cn("grid grid-cols-2 gap-2.5 sm:gap-4", assets.length > 2 && "lg:grid-cols-3", assets.length > 3 && "2xl:grid-cols-4")}>
        {assets.map((a, i) => {
          const kept = keep.has(a.id);
          return (
            <div key={a.id} className={cn("min-w-0 overflow-hidden rounded-3xl border-2 bg-surface shadow-card transition", kept ? "border-success" : "border-line")}>
              <div className="relative">
                <button
                  onClick={() => toggle(a.id)}
                  aria-pressed={kept}
                  aria-label={`${a.fileName}: ${t(kept ? "sort.keep" : "sort.trash")}`}
                  className="block h-[34vh] min-h-44 w-full bg-surface-2 lg:h-[44vh]"
                >
                  <img src={thumb(a.id, "preview")} alt="" className={cn("size-full object-contain transition", !kept && "opacity-45 grayscale")} draggable={false} />
                </button>
                <span
                  className={cn(
                    "pointer-events-none absolute top-2 left-2 flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold text-white",
                    kept ? "bg-[var(--sort-keep)]" : "bg-[var(--sort-trash)]",
                  )}
                >
                  {kept ? <Check className="size-3.5" strokeWidth={3.2} /> : <Trash2 className="size-3.5" />}
                  {t(kept ? "sort.keep" : "sort.trash")}
                </span>
                <button
                  onClick={() => setViewer(i)}
                  aria-label={t("photos.dup.zoom")}
                  title={t("photos.dup.zoom")}
                  className="absolute right-2 bottom-2 flex size-9 items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/70"
                >
                  <Expand className="size-4" />
                </button>
              </div>
              <div className="space-y-0.5 p-3 text-[12.5px] text-muted">
                <div className="truncate text-[13.5px] font-semibold text-fg" title={a.fileName}>
                  {a.fileName}
                </div>
                <Fact good={sharpest(a)}>{a.width && a.height ? `${a.width} × ${a.height}` : "–"}</Fact>
                <Fact good={biggest(a)}>{a.size ? formatBytes(a.size, locale) : "–"}</Fact>
                <div className="truncate">{dateText(new Date(a.createdAt), locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</div>
                <div className="truncate">{a.camera ?? t("photos.dup.noCamera")}</div>
                {a.place && <div className="truncate">{a.place}</div>}
                {a.id === best && (
                  <div className="flex items-center gap-1 pt-1 font-semibold text-accent">
                    <Sparkles className="size-3.5 shrink-0" />
                    <span className="truncate">{t("photos.dup.best")}</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mx-auto grid max-w-xl grid-cols-2 gap-2">
        <Button size="lg" disabled={busy} onClick={() => onResolve({ id: group.id, keep: assets.map((a) => a.id), trash: [] })}>
          {t("photos.dup.keepAll")}
        </Button>
        <Button
          size="lg"
          variant="primary"
          loading={busy}
          disabled={!keep.size || !trash.length}
          icon={<Trash2 className="size-4" />}
          onClick={() => onResolve({ id: group.id, keep: [...keep], trash: trash.map((a) => a.id) })}
        >
          {t("photos.dup.trashN", { n: trash.length })}
        </Button>
      </div>
      <p className="text-center text-[12.5px] text-subtle">{t("photos.dup.mergeHint")}</p>
      {viewer !== null && <PhotoViewer assets={assets} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} tools={() => null} />}
    </>
  );
}

function Fact({ good, children }: { good: boolean; children: ReactNode }) {
  return <div className={cn("truncate tabular-nums", good && "font-semibold text-success")}>{children}</div>;
}
