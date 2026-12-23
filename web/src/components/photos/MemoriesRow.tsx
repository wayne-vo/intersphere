import { useMemo, useState } from "react";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { placeholderUrl, thumb, useMemories } from "@/lib/photos";
import { PhotoViewer } from "./PhotoViewer";

/**
 * "An diesem Tag" above the timeline: one row, one small card per year. It stays above the photo
 * frame (with the newest photos at the bottom its top is never seen), so it has to stay low.
 * A card opens the viewer at that year; swiping goes on into the other years.
 */
export function MemoriesRow() {
  const { t, locale } = useT();
  const mem = useMemories();
  const [viewer, setViewer] = useState<number | null>(null);
  const groups = useMemo(() => (mem.data ?? []).filter((g) => g.assets.length > 0), [mem.data]);
  const all = useMemo(() => groups.flatMap((g) => g.assets), [groups]);
  if (!groups.length) return null;
  const thisYear = new Date().getFullYear();
  return (
    <section aria-label={t("today.memories")} className="mb-2.5 md:mb-4">
      <h2 className="mb-1.5 px-4 text-[13px] font-semibold text-muted sm:px-0">{t("today.memories")}</h2>
      <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 sm:px-0">
        {groups.map((g, i) => {
          const cover = g.assets.find((a) => a.type === "IMAGE") ?? g.assets[0];
          const ago = thisYear - g.year;
          return (
            <button
              key={g.year}
              onClick={() => setViewer(groups.slice(0, i).reduce((n, x) => n + x.assets.length, 0))}
              className="flex shrink-0 items-center gap-2.5 rounded-2xl border border-line bg-surface p-1 pr-3.5 text-left transition hover:border-line-strong active:scale-[0.98]"
            >
              <span
                className="h-11 w-14 shrink-0 overflow-hidden rounded-xl bg-surface-2 bg-cover md:h-14 md:w-20"
                style={{ backgroundImage: `url(${placeholderUrl(cover.thumbhash) ?? ""})` }}
              >
                <img src={thumb(cover.id, "thumbnail")} alt="" className="size-full object-cover" />
              </span>
              <span>
                <span className="block text-[13.5px] font-semibold whitespace-nowrap">{t(ago === 1 ? "today.yearAgo" : "today.yearsAgo", { n: ago })}</span>
                <span className="block text-[12px] whitespace-nowrap text-subtle">
                  {g.year} · {t(g.assets.length === 1 ? "photos.item" : "photos.items", { n: formatNumber(g.assets.length, locale) })}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {viewer !== null && <PhotoViewer assets={all} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </section>
  );
}
