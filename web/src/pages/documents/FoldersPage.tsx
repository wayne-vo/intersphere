import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { Building2, CalendarDays, ChevronRight, FileStack, Folder, FolderTree, LayoutGrid, List, Tag as TagIcon } from "lucide-react";
import { useConnections } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT, type MessageKey } from "@/lib/i18n";
import { emptyFilter, useDocumentIndex, useDocuments, usePaperlessMeta, type DocFilter, type IndexEntry, type PMeta } from "@/lib/paperless";
import { useIsDesktop } from "@/components/files/FileCollection";
import { serviceColor } from "@/components/ServiceIcon";
import { Card, Notice, Spinner, cn } from "@/components/ui";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { DocCard, DocTable, Grid } from "./DocumentsPage";

/**
 * Virtual folders over Paperless: the same documents seen as a folder tree, by year,
 * correspondent, document type or tag. Nothing is copied; every folder is a filter.
 *
 *   /documents/folders                     → the four views
 *   /documents/folders/year                → 2026, 2025, …
 *   /documents/folders/year/2025           → correspondents in 2025 (+ “all”)
 *   /documents/folders/year/2025/c12       → the documents
 */
type Dim = "year" | "corr" | "type" | "tag";
const order: Record<Dim, Dim> = { year: "corr", corr: "year", type: "year", tag: "year" };
const views: { by: Dim; label: MessageKey; hint: MessageKey; icon: typeof Folder }[] = [
  { by: "year", label: "folders.byYear", hint: "folders.byYearHint", icon: CalendarDays },
  { by: "corr", label: "folders.byCorrespondent", hint: "folders.byCorrespondentHint", icon: Building2 },
  { by: "type", label: "folders.byType", hint: "folders.byTypeHint", icon: FileStack },
  { by: "tag", label: "folders.byTag", hint: "folders.byTagHint", icon: TagIcon },
];
const ALL = "all";

/** A path segment: "2025" for a year, "c12"/"t3"/"g7" for ids, "c0"/"t0" for “none”. */
function seg(dim: Dim, key: number) {
  return dim === "year" ? String(key) : `${{ corr: "c", type: "t", tag: "g" }[dim]}${key}`;
}
function parse(dim: Dim, s: string | undefined): number | null {
  if (!s) return null;
  const n = Number(dim === "year" ? s : s.slice(1));
  return Number.isFinite(n) ? n : null;
}

function keyOf(dim: Dim, e: IndexEntry): number[] {
  if (dim === "year") return [e.y];
  if (dim === "corr") return [e.c ?? 0];
  if (dim === "type") return [e.t ?? 0];
  return e.g;
}

function matches(e: IndexEntry, dim: Dim, key: number) {
  return keyOf(dim, e).includes(key);
}

export function FoldersPage() {
  const { data, isLoading } = useConnections();
  const conn = data?.find((c) => c.service === "paperless");
  if (isLoading) return <Spinner />;
  if (!conn?.connected) return <ComingSoonPage service="paperless" />;
  return <FoldersInner />;
}

function FoldersInner() {
  const { t } = useT();
  const params = useParams();
  const by = (["year", "corr", "type", "tag"] as const).find((d) => d === params.by) ?? null;
  const second = by ? order[by] : null;
  const k1 = by ? parse(by, params.first) : null;
  const all2 = params.second === ALL;
  const k2 = second && !all2 ? parse(second, params.second) : null;
  const index = useDocumentIndex();
  const meta = usePaperlessMeta();

  const name = (dim: Dim, key: number) => labelOf(dim, key, meta.data, t);
  const base = "/documents/folders";
  const crumbs: { to: string; label: string }[] = [{ to: base, label: t("folders.title") }];
  if (by) crumbs.push({ to: `${base}/${by}`, label: t(views.find((v) => v.by === by)!.label) });
  if (by && k1 != null) crumbs.push({ to: `${base}/${by}/${seg(by, k1)}`, label: name(by, k1) });
  if (by && second && k1 != null && (k2 != null || all2)) crumbs.push({ to: "", label: all2 ? t("folders.all") : name(second, k2!) });

  const showDocs = !!by && k1 != null && (k2 != null || all2);

  return (
    <div>
      <div className="mb-5 animate-fade-up">
        <div className="mb-3 h-1 w-7 rounded-full" style={{ background: serviceColor.paperless }} />
        <nav className="no-scrollbar mb-1 flex items-center gap-1 overflow-x-auto text-[13.5px] font-medium whitespace-nowrap text-subtle">
          <Link to="/documents" className="rounded-lg px-1.5 py-1 hover:bg-surface-2 hover:text-fg">
            {t("nav.documents")}
          </Link>
          {crumbs.slice(0, -1).map((c) => (
            <span key={c.to} className="flex items-center gap-1">
              <ChevronRight className="size-3.5 shrink-0" />
              <Link to={c.to} className="rounded-lg px-1.5 py-1 hover:bg-surface-2 hover:text-fg">
                {c.label}
              </Link>
            </span>
          ))}
        </nav>
        <h1 className="font-display text-[30px] leading-tight font-extrabold tracking-tight md:text-[38px]">{crumbs[crumbs.length - 1].label}</h1>
      </div>

      {index.isError ? (
        <Notice tone="danger">{errorMessage(t, index.error)}</Notice>
      ) : !by ? (
        <ViewPicker index={index.data} meta={meta.data} />
      ) : showDocs ? (
        <Documents
          filter={{
            ...emptyFilter,
            ...toFilter(by, k1!),
            ...(k2 != null && second ? toFilter(second, k2) : {}),
            tags: [...(by === "tag" ? [k1!] : []), ...(second === "tag" && k2 != null ? [k2] : [])],
          }}
        />
      ) : index.isLoading || meta.isLoading ? (
        <FolderSkeleton />
      ) : (
        <Folders
          entries={index.data ?? []}
          dim={k1 == null ? by : second!}
          within={k1 == null ? null : { dim: by, key: k1 }}
          base={k1 == null ? `${base}/${by}` : `${base}/${by}/${seg(by, k1)}`}
          meta={meta.data}
        />
      )}
    </div>
  );
}

function toFilter(dim: Dim, key: number): Partial<DocFilter> {
  if (dim === "year") return { year: key };
  if (dim === "corr") return { correspondent: key };
  if (dim === "type") return { documentType: key };
  return {};
}

function labelOf(dim: Dim, key: number, meta: PMeta | undefined, t: ReturnType<typeof useT>["t"]) {
  if (dim === "year") return String(key || "—");
  if (dim === "corr") return key === 0 ? t("folders.noCorrespondent") : (meta?.correspondents.find((c) => c.id === key)?.name ?? "…");
  if (dim === "type") return key === 0 ? t("folders.noType") : (meta?.documentTypes.find((c) => c.id === key)?.name ?? "…");
  return meta?.tags.find((x) => x.id === key)?.name ?? "…";
}

// ---- Level 0: the four views --------------------------------------------------------------

function ViewPicker({ index, meta }: { index?: IndexEntry[]; meta?: PMeta }) {
  const { t, locale } = useT();
  const groups = (dim: Dim) => (index ? new Set(index.flatMap((e) => keyOf(dim, e))).size : null);
  return (
    <>
      <p className="mb-4 max-w-2xl text-[14px] text-muted">{t("folders.intro")}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {views.map((v) => {
          const n = groups(v.by);
          return (
            <Link
              key={v.by}
              to={`/documents/folders/${v.by}`}
              className="group flex items-start gap-3.5 rounded-3xl border border-line bg-surface p-4 shadow-card transition hover:-translate-y-0.5 hover:border-line-strong active:scale-[0.99]"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl text-white" style={{ background: serviceColor.paperless }}>
                <v.icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15.5px] font-bold">{t(v.label)}</span>
                <span className="block text-[12.5px] text-muted">{t(v.hint)}</span>
                <span className="mt-1.5 block text-[12px] font-semibold text-subtle">{n == null || !meta ? "…" : t("folders.folderCount", { n: formatNumber(n, locale) })}</span>
              </span>
              <ChevronRight className="mt-3 size-4 shrink-0 text-subtle transition group-hover:translate-x-0.5" />
            </Link>
          );
        })}
      </div>
    </>
  );
}

// ---- Levels 1 and 2: folders ----------------------------------------------------------------

function Folders({ entries, dim, within, base, meta }: { entries: IndexEntry[]; dim: Dim; within: { dim: Dim; key: number } | null; base: string; meta?: PMeta }) {
  const { t, locale } = useT();
  const list = useMemo(() => {
    const scope = within ? entries.filter((e) => matches(e, within.dim, within.key)) : entries;
    const counts = new Map<number, number>();
    for (const e of scope) for (const k of keyOf(dim, e)) counts.set(k, (counts.get(k) ?? 0) + 1);
    const rows = [...counts.entries()].map(([key, n]) => ({ key, n, label: labelOf(dim, key, meta, t) }));
    if (dim === "year") rows.sort((a, b) => b.key - a.key);
    // “None” last, the rest alphabetically.
    else rows.sort((a, b) => (a.key === 0 ? 1 : b.key === 0 ? -1 : a.label.localeCompare(b.label, locale)));
    return { rows, total: scope.length };
  }, [entries, dim, within, meta, t, locale]);

  if (!list.rows.length) return <Card className="px-6 py-14 text-center text-[14.5px] text-muted">{t("documents.empty")}</Card>;

  const color = (key: number) => (dim === "tag" ? meta?.tags.find((x) => x.id === key)?.color : undefined);
  return (
    <>
      <p className="mb-4 text-[13.5px] text-muted">
        {t("folders.summary", { folders: formatNumber(list.rows.length, locale), docs: formatNumber(list.total, locale) })}
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {within && <FolderRow to={`${base}/${ALL}`} label={t("folders.all")} count={list.total} icon={<FolderTree className="size-5" />} />}
        {list.rows.map((r) => (
          <FolderRow key={r.key} to={`${base}/${seg(dim, r.key)}`} label={r.label} count={r.n} muted={r.key === 0 && dim !== "year"} color={color(r.key)} />
        ))}
      </div>
    </>
  );
}

function FolderRow({ to, label, count, color, muted, icon }: { to: string; label: string; count: number; color?: string; muted?: boolean; icon?: ReactNode }) {
  const { locale } = useT();
  return (
    <Link
      to={to}
      className="group flex items-center gap-3 rounded-2xl border border-line bg-surface px-3.5 py-3 shadow-card transition hover:border-line-strong hover:bg-surface-2 active:scale-[0.99]"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl" style={{ color: color ?? serviceColor.paperless, background: `color-mix(in oklab, ${color ?? serviceColor.paperless} 14%, transparent)` }}>
        {icon ?? <Folder className="size-5" fill="currentColor" fillOpacity={0.25} />}
      </span>
      <span className={cn("min-w-0 flex-1 truncate text-[14.5px] font-semibold", muted && "text-muted italic")}>{label}</span>
      <span className="text-[12.5px] font-semibold text-subtle tabular-nums">{formatNumber(count, locale)}</span>
      <ChevronRight className="size-4 shrink-0 text-subtle transition group-hover:translate-x-0.5" />
    </Link>
  );
}

function FolderSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 9 }).map((_, i) => (
        <div key={i} className="h-16 animate-pulse rounded-2xl bg-surface-2" />
      ))}
    </div>
  );
}

// ---- Level 3: the documents -----------------------------------------------------------------

function Documents({ filter }: { filter: DocFilter }) {
  const { t, locale } = useT();
  const desktop = useIsDesktop();
  const [ordering, setOrdering] = useState<DocFilter["ordering"]>("-created");
  const [view, setView] = useState<"grid" | "list">(() => (localStorage.getItem("intersphere.documents.view.desktop") as "grid" | "list" | null) ?? "list");
  const docs = useDocuments({ ...filter, ordering });
  const meta = usePaperlessMeta();
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && docs.hasNextPage && !docs.isFetchingNextPage && docs.fetchNextPage(), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [docs]);
  const items = useMemo(() => docs.data?.pages.flatMap((p) => p.results) ?? [], [docs.data]);
  const total = docs.data?.pages[0]?.count ?? 0;
  const tagMap = useMemo(() => new Map(meta.data?.tags.map((x) => [x.id, x])), [meta.data]);
  const corrMap = useMemo(() => new Map(meta.data?.correspondents.map((c) => [c.id, c.name])), [meta.data]);
  const typeMap = useMemo(() => new Map(meta.data?.documentTypes.map((c) => [c.id, c.name])), [meta.data]);
  const asTable = desktop && view === "list";

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-[13.5px] text-muted">{docs.isLoading ? t("common.loading") : total === 1 ? t("documents.countOne") : t("documents.count", { n: formatNumber(total, locale) })}</p>
        <div className="hidden rounded-xl border border-line bg-surface p-0.5 md:flex">
          {(["grid", "list"] as const).map((m) => (
            <button
              key={m}
              onClick={() => {
                setView(m);
                try {
                  localStorage.setItem("intersphere.documents.view.desktop", m);
                } catch {
                  /* ignore */
                }
              }}
              className={cn("rounded-[10px] p-2", view === m ? "bg-surface-2 text-fg" : "text-subtle hover:text-fg")}
              aria-label={m === "grid" ? t("files.gridView") : t("files.listView")}
            >
              {m === "grid" ? <LayoutGrid className="size-4" /> : <List className="size-4" />}
            </button>
          ))}
        </div>
      </div>
      {docs.isError ? (
        <Notice tone="danger">{errorMessage(t, docs.error)}</Notice>
      ) : docs.isLoading ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Card className="px-6 py-14 text-center text-[14.5px] text-muted">{t("documents.noResults")}</Card>
      ) : asTable ? (
        <DocTable items={items} tagMap={tagMap} corrMap={corrMap} typeMap={typeMap} ordering={ordering} onOrdering={setOrdering} />
      ) : (
        <Grid>
          {items.map((d) => (
            <DocCard key={d.id} doc={d} tagMap={tagMap} correspondent={d.correspondent ? corrMap.get(d.correspondent) : undefined} />
          ))}
        </Grid>
      )}
      <div ref={sentinel} className="h-10" />
      {docs.isFetchingNextPage && <Spinner className="mx-auto" />}
    </>
  );
}
