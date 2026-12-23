import { useState } from "react";
import { Link } from "react-router";
import { useT } from "@/lib/i18n";
import { usePaged } from "@/lib/photos";
import { useTileLook, PhotoGrid } from "./PhotoGrid";
import { PhotoViewer } from "./PhotoViewer";

export const textSearchPath = (q: string) => `/photos/find/text?q=${encodeURIComponent(q)}`;
export const textSearchKey = (q: string) => ["photos", "search-text", q] as const;

/** Photos with the search text in the picture (signs, receipts, screenshots). */
export function useTextMatches(q: string) {
  return usePaged(textSearchKey(q), textSearchPath(q), q.trim().length >= 2);
}

/** Search results, second part: up to `rows` rows of photos containing the text; the rest is behind "Alle". */
export function TextMatches({ q, rows = 2 }: { q: string; rows?: number }) {
  const { t } = useT();
  const { cols } = useTileLook();
  const res = useTextMatches(q);
  const [viewer, setViewer] = useState<number | null>(null);
  const all = res.data?.pages[0]?.items ?? [];
  if (!all.length) return null;
  const items = all.slice(0, cols * rows);
  return (
    <section className="pb-5">
      <div className="mb-2 flex items-baseline justify-between gap-3 px-4 sm:px-0">
        <h2 className="font-display text-[18px] font-extrabold tracking-tight">{t("find.text")}</h2>
        {all.length > items.length && (
          <Link to={`/photos?q=${encodeURIComponent(q)}&in=text`} className="shrink-0 text-[14px] font-semibold text-accent">
            {t("today.all")}
          </Link>
        )}
      </div>
      <PhotoGrid assets={items} onOpen={setViewer} />
      {viewer !== null && <PhotoViewer assets={items} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </section>
  );
}
