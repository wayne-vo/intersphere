import { dateText } from "@/lib/intl";
import { useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, PartyPopper } from "lucide-react";
import { api } from "@/lib/api";
import { isLight, useAreas, type Area } from "@/lib/areas";
import { errorMessage, useT } from "@/lib/i18n";
import { emptyFilter, thumbUrl, useDocuments, usePaperlessMeta, type PDoc } from "@/lib/paperless";
import { AreaSuggestions } from "@/components/areas/AreaDialogs";
import { Button, Card, Notice, PageHeader, Spinner, cn } from "@/components/ui";

/**
 * "Zu prüfen": everything Paperless has not filed yet. One tap on an area files the
 * document there (adds the area's tag, removes the inbox tag).
 */
export function InboxPage() {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const docs = useDocuments({ ...emptyFilter, inbox: true });
  const meta = usePaperlessMeta();
  const areas = useAreas();
  const targets = (areas.data ?? []).filter((a) => a.paperlessTag);
  const [done, setDone] = useState<Record<number, Area>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [suggest, setSuggest] = useState(false);

  const all = docs.data?.pages.flatMap((p) => p.results) ?? [];
  const open = all.filter((d) => !done[d.id]);
  const total = docs.data?.pages[0]?.count ?? 0;
  const correspondent = (id: number | null) => (id ? meta.data?.correspondents.find((c) => c.id === id)?.name : undefined);

  async function file(doc: PDoc, area: Area) {
    setBusy(doc.id);
    setError(null);
    try {
      await api(`/areas/${area.id}/assign`, { body: { documentId: doc.id } });
      setDone((d) => ({ ...d, [doc.id]: area }));
      void qc.invalidateQueries({ queryKey: ["paperless", "meta"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(null);
    }
  }

  const filedNow = Object.keys(done).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("inbox.title")}
        subtitle={docs.isLoading ? undefined : t("inbox.subtitle", { n: Math.max(0, total - filedNow) })}
        accent="var(--svc-paperless)"
      />
      {error && <Notice tone="danger">{error}</Notice>}
      {!areas.isLoading && targets.length === 0 && (
        <Card className="space-y-3 p-5">
          <p className="text-[14px] text-muted">{t("inbox.noAreas")}</p>
          <Button variant="primary" onClick={() => setSuggest(true)}>
            {t("areas.suggest")}
          </Button>
        </Card>
      )}
      {docs.isLoading ? (
        <Spinner />
      ) : open.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 px-5 py-12 text-center">
          <PartyPopper className="size-9 text-accent" />
          <p className="font-display text-[18px] font-bold">{t("inbox.empty")}</p>
        </Card>
      ) : (
        <ul className="space-y-3">
          {open.map((d) => (
            <li key={d.id}>
              <Card className={cn("p-3.5 transition", busy === d.id && "opacity-60")}>
                <div className="flex gap-3">
                  <Link to={`/documents/${d.id}`} className="relative h-24 w-[72px] shrink-0 overflow-hidden rounded-xl border border-line bg-surface-2">
                    <img src={thumbUrl(d.id)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover object-top" />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <Link to={`/documents/${d.id}`} className="line-clamp-2 text-[15px] leading-snug font-semibold hover:underline">
                      {d.title}
                    </Link>
                    <div className="mt-0.5 truncate text-[12.5px] text-subtle">
                      {[correspondent(d.correspondent), d.created && dateText(new Date(d.created), locale, { day: "numeric", month: "short", year: "numeric" })]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                    <Link to={`/documents/${d.id}`} className="mt-1 inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent">
                      {t("inbox.details")}
                      <ExternalLink className="size-3" />
                    </Link>
                  </div>
                </div>
                {targets.length > 0 && (
                  <div className="no-scrollbar -mx-3.5 mt-3 flex gap-2 overflow-x-auto px-3.5">
                    {targets.map((a) => (
                      <button
                        key={a.id}
                        disabled={busy !== null}
                        onClick={() => file(d, a)}
                        className="shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-semibold shadow-sm transition hover:brightness-110 active:scale-95 disabled:opacity-60"
                        style={{ background: a.color, color: isLight(a.color) ? "#14121f" : "#fff" }}
                      >
                        {a.name}
                      </button>
                    ))}
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {docs.hasNextPage && (
        <div className="text-center">
          <Button size="sm" loading={docs.isFetchingNextPage} onClick={() => docs.fetchNextPage()}>
            {t("inbox.more")}
          </Button>
        </div>
      )}
      {filedNow > 0 && (
        <Card className="space-y-2 p-4">
          <div className="text-[12px] font-bold tracking-wider text-subtle uppercase">{t("inbox.filed")}</div>
          <ul className="space-y-1.5">
            {all
              .filter((d) => done[d.id])
              .map((d) => (
                <li key={d.id} className="flex items-center gap-2 text-[13.5px]">
                  <Check className="size-4 shrink-0 text-success" />
                  <span className="min-w-0 flex-1 truncate">{d.title}</span>
                  <span className="shrink-0 rounded-full px-2 py-0.5 text-[11.5px] font-semibold" style={{ background: done[d.id].color, color: isLight(done[d.id].color) ? "#14121f" : "#fff" }}>
                    {done[d.id].name}
                  </span>
                </li>
              ))}
          </ul>
        </Card>
      )}
      {suggest && <AreaSuggestions onClose={() => setSuggest(false)} />}
    </div>
  );
}
