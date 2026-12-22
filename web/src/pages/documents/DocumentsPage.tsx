import { dateText } from "@/lib/intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowDownUp, Building2, Check, ChevronDown, Eye, EyeOff, FileStack, FolderTree, Inbox, LayoutGrid, List, Plus, Search, Tag as TagIcon, X } from "lucide-react";
import { useNavigate } from "react-router";
import { dash, TableCells, TableHead, useTableColumns, type Column } from "@/components/DataTable";
import { useIsDesktop } from "@/components/files/FileCollection";
import { useConnections } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT, type MessageKey } from "@/lib/i18n";
import { emptyFilter, thumbUrl, useDocuments, usePaperlessMeta, type DocFilter, type HiddenDefaults, type PDoc, type PMeta, type PTag } from "@/lib/paperless";
import { usePrefs, useSetPref } from "@/lib/prefs";
import { serviceColor } from "@/components/ServiceIcon";
import { Button, Card, Input, Modal, Notice, Spinner, cn } from "@/components/ui";
import { usePaperlessUpload } from "@/components/documents/PaperlessUploads";
import { ComingSoonPage } from "@/pages/ComingSoon";

export function DocumentsPage() {
  const { data, isLoading } = useConnections();
  const conn = data?.find((c) => c.service === "paperless");
  if (isLoading) return <Spinner />;
  if (!conn?.connected) return <ComingSoonPage service="paperless" />;
  return <DocumentsInner />;
}

const HIDDEN_PREF = "documents.hidden";
const ids = (v: string | null) => (v ?? "").split(",").filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n > 0);
const sameIds = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));

/** The saved default of what to hide, read from the user's prefs (same on every device). */
function useHiddenDefaults(): { defaults: HiddenDefaults; ready: boolean; save: (h: HiddenDefaults) => void } {
  const prefs = usePrefs();
  const set = useSetPref();
  const raw = prefs.data?.[HIDDEN_PREF] as Partial<HiddenDefaults> | undefined;
  const defaults = useMemo<HiddenDefaults>(
    () => ({ tags: raw?.tags ?? [], correspondents: raw?.correspondents ?? [], types: raw?.types ?? [] }),
    [raw],
  );
  const save = (h: HiddenDefaults) => set(HIDDEN_PREF, h.tags.length || h.correspondents.length || h.types.length ? h : null);
  return { defaults, ready: prefs.isSuccess || prefs.isError, save };
}

/**
 * Filter state lives in the URL so the back button and links work.
 * Hidden items: without `x` in the URL the saved defaults apply; `x=1` means the URL says
 * exactly what is hidden (possibly nothing), so "show all" survives reloads and links.
 */
function useFilter(defaults: HiddenDefaults): [DocFilter & Required<Pick<DocFilter, "excludeTags" | "excludeCorrespondents" | "excludeTypes">>, (f: Partial<DocFilter>) => void, boolean] {
  const [params, setParams] = useSearchParams();
  const explicit = params.has("x");
  const filter = {
    query: params.get("q") ?? "",
    tags: ids(params.get("tags")),
    correspondent: params.get("corr") ? Number(params.get("corr")) : null,
    documentType: params.get("type") ? Number(params.get("type")) : null,
    inbox: params.get("inbox") === "1",
    ordering: (params.get("sort") as DocFilter["ordering"]) ?? emptyFilter.ordering,
    excludeTags: explicit ? ids(params.get("xtags")) : defaults.tags,
    excludeCorrespondents: explicit ? ids(params.get("xcorr")) : defaults.correspondents,
    excludeTypes: explicit ? ids(params.get("xtype")) : defaults.types,
  };
  const update = (p: Partial<DocFilter>) => {
    const f = { ...filter, ...p };
    const next = new URLSearchParams();
    if (f.query) next.set("q", f.query);
    if (f.tags.length) next.set("tags", f.tags.join(","));
    if (f.correspondent) next.set("corr", String(f.correspondent));
    if (f.documentType) next.set("type", String(f.documentType));
    if (f.inbox) next.set("inbox", "1");
    if (f.ordering !== emptyFilter.ordering) next.set("sort", f.ordering);
    const isDefault =
      sameIds(f.excludeTags ?? [], defaults.tags) &&
      sameIds(f.excludeCorrespondents ?? [], defaults.correspondents) &&
      sameIds(f.excludeTypes ?? [], defaults.types);
    if (!isDefault) {
      next.set("x", "1");
      if (f.excludeTags?.length) next.set("xtags", f.excludeTags.join(","));
      if (f.excludeCorrespondents?.length) next.set("xcorr", f.excludeCorrespondents.join(","));
      if (f.excludeTypes?.length) next.set("xtype", f.excludeTypes.join(","));
    }
    setParams(next, { replace: true });
  };
  return [filter, update, explicit];
}

type Kind = "tags" | "corr" | "type";
const exKeyOf = { tags: "excludeTags", corr: "excludeCorrespondents", type: "excludeTypes" } as const;
const defKeyOf = { tags: "tags", corr: "correspondents", type: "types" } as const;
const selectedOf = (f: Partial<DocFilter>, k: Kind): number[] | undefined =>
  k === "tags" ? f.tags : k === "corr" ? (f.correspondent === undefined ? undefined : f.correspondent ? [f.correspondent] : []) : f.documentType === undefined ? undefined : f.documentType ? [f.documentType] : [];

/**
 * Choosing a hidden entry as a filter shows it for that search; choosing it off again hides it
 * again, so looking for something in TDS does not undo the hidden setting. Entries the user
 * showed on purpose with the eye stay shown.
 */
function useRestoringFilter(filter: ReturnType<typeof useFilter>[0], setFilter: (f: Partial<DocFilter>) => void, defaults: HiddenDefaults) {
  const suspended = useRef(new Set<string>());
  const shownByUser = useRef(new Set<string>());
  const update = (p: Partial<DocFilter>) => {
    const next: Partial<DocFilter> = { ...p };
    for (const k of ["tags", "corr", "type"] as Kind[]) {
      const exKey = exKeyOf[k];
      const before = selectedOf(filter, k) ?? [];
      const after = selectedOf(p, k);
      const exBefore = filter[exKey];
      if (after === undefined) {
        // Only the eye changed: remember what the user shows on purpose.
        const exAfter = p[exKey];
        if (!exAfter) continue;
        for (const id of exBefore) if (!exAfter.includes(id)) (shownByUser.current.add(`${k}:${id}`), suspended.current.delete(`${k}:${id}`));
        for (const id of exAfter) shownByUser.current.delete(`${k}:${id}`);
        continue;
      }
      const ex = [...(p[exKey] ?? exBefore)];
      for (const id of after) if (!before.includes(id) && exBefore.includes(id)) suspended.current.add(`${k}:${id}`);
      for (const id of before) {
        if (after.includes(id)) continue;
        const key = `${k}:${id}`;
        const wasHidden = suspended.current.has(key) || (defaults[defKeyOf[k]].includes(id) && !shownByUser.current.has(key));
        suspended.current.delete(key);
        if (wasHidden && !ex.includes(id)) ex.push(id);
      }
      if (!sameIds(ex, exBefore)) next[exKey] = ex;
    }
    setFilter(next);
  };
  const reset = (p: Partial<DocFilter>) => {
    suspended.current.clear();
    shownByUser.current.clear();
    setFilter(p);
  };
  return { update, reset };
}

const SEARCH_HIDDEN_KEY = "intersphere.documents.searchHidden";

function DocumentsInner() {
  const { t, locale } = useT();
  const hidden = useHiddenDefaults();
  const [filter, setRawFilter] = useFilter(hidden.defaults);
  const { update: setFilter, reset: resetFilter } = useRestoringFilter(filter, setRawFilter, hidden.defaults);
  const [query, setQuery] = useState(filter.query);
  const [searchHidden, setSearchHiddenState] = useState(() => localStorage.getItem(SEARCH_HIDDEN_KEY) === "1");
  const setSearchHidden = (v: boolean) => {
    setSearchHiddenState(v);
    try {
      localStorage.setItem(SEARCH_HIDDEN_KEY, v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };
  const meta = usePaperlessMeta();
  // A search may include hidden documents on request; browsing never does.
  const includeHidden = searchHidden && !!filter.query.trim();
  const effective = includeHidden ? { ...filter, excludeTags: [], excludeCorrespondents: [], excludeTypes: [] } : filter;
  // Wait for the saved defaults, otherwise the hidden documents flash up first.
  const docs = useDocuments(effective, hidden.ready);
  const { send } = usePaperlessUpload();
  const fileInput = useRef<HTMLInputElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [picker, setPicker] = useState<null | "tags" | "corr" | "type" | "sort">(null);
  const desktop = useIsDesktop();
  const [view, setView] = useState<"grid" | "list">(() => (localStorage.getItem("intersphere.documents.view.desktop") as "grid" | "list" | null) ?? "list");
  const changeView = (v: "grid" | "list") => {
    setView(v);
    try {
      localStorage.setItem("intersphere.documents.view.desktop", v);
    } catch {
      /* ignore */
    }
  };
  const asTable = desktop && view === "list";

  // Debounced search.
  useEffect(() => {
    const h = window.setTimeout(() => query !== filter.query && setFilter({ query }), 350);
    return () => window.clearTimeout(h);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  // Infinite scroll.
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && docs.hasNextPage && !docs.isFetchingNextPage && docs.fetchNextPage(), {
      rootMargin: "600px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [docs]);

  const items = useMemo(() => docs.data?.pages.flatMap((p) => p.results) ?? [], [docs.data]);
  const total = docs.data?.pages[0]?.count ?? 0;
  const excluded = filter.excludeTags.length + filter.excludeCorrespondents.length + filter.excludeTypes.length;
  const isDefaultHidden =
    sameIds(filter.excludeTags, hidden.defaults.tags) &&
    sameIds(filter.excludeCorrespondents, hidden.defaults.correspondents) &&
    sameIds(filter.excludeTypes, hidden.defaults.types);
  const hasDefaults = hidden.defaults.tags.length + hidden.defaults.correspondents.length + hidden.defaults.types.length > 0;
  const active = filter.tags.length || filter.correspondent || filter.documentType || filter.inbox || filter.query || !isDefaultHidden;
  const tagMap = useMemo(() => new Map(meta.data?.tags.map((t) => [t.id, t])), [meta.data]);
  const corrMap = useMemo(() => new Map(meta.data?.correspondents.map((c) => [c.id, c.name])), [meta.data]);
  const typeMap = useMemo(() => new Map(meta.data?.documentTypes.map((c) => [c.id, c.name])), [meta.data]);

  return (
    <div>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept="application/pdf,image/*,.docx,.odt,.txt,.eml,.xlsx,.pptx"
        hidden
        onChange={(e) => {
          send(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="animate-fade-up">
          <div className="mb-3 h-1 w-7 rounded-full" style={{ background: serviceColor.paperless }} />
          <h1 className="font-display text-[34px] leading-tight font-extrabold tracking-tight md:text-[40px]">{t("nav.documents")}</h1>
          <p className="mt-1 text-[14px] text-muted">
            {docs.isLoading ? t("common.loading") : total === 1 ? t("documents.countOne") : t("documents.count", { n: formatNumber(total, locale) })}
          </p>
        </div>
        <div className="hidden items-center gap-2 md:flex">
          <div className="flex rounded-xl border border-line bg-surface p-0.5">
            {(["grid", "list"] as const).map((m) => (
              <button
                key={m}
                onClick={() => changeView(m)}
                className={cn("rounded-[10px] p-2", view === m ? "bg-surface-2 text-fg" : "text-subtle hover:text-fg")}
                aria-label={m === "grid" ? t("files.gridView") : t("files.listView")}
              >
                {m === "grid" ? <LayoutGrid className="size-4" /> : <List className="size-4" />}
              </button>
            ))}
          </div>
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => fileInput.current?.click()}>
            {t("documents.upload")}
          </Button>
        </div>
      </div>

      <label className="mb-3 flex h-12 items-center gap-2.5 rounded-2xl border border-line bg-surface px-4 shadow-card">
        <Search className="size-5 shrink-0 text-subtle" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("documents.search")}
          className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-subtle"
          enterKeyHint="search"
        />
        {query && excludedCount(filter) > 0 && (
          <button
            type="button"
            onClick={() => setSearchHidden(!searchHidden)}
            aria-pressed={searchHidden}
            title={t("documents.searchHidden")}
            className={cn(
              "flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-semibold transition",
              searchHidden ? "bg-fg text-bg" : "bg-surface-2 text-muted hover:text-fg",
            )}
          >
            {searchHidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
            <span className="hidden sm:inline">{t("documents.searchHidden")}</span>
          </button>
        )}
        {query && (
          <button onClick={() => (setQuery(""), setFilter({ query: "" }))} aria-label={t("common.close")}>
            <X className="size-4 text-subtle" />
          </button>
        )}
      </label>

      <div className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <Link
          to="/documents/folders"
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-muted transition hover:text-fg"
        >
          <FolderTree className="size-4" />
          {t("folders.title")}
        </Link>
        <Chip active={filter.inbox} icon={<Inbox className="size-4" />} onClick={() => setFilter({ inbox: !filter.inbox })}>
          {t("documents.inbox")}
        </Chip>
        <Chip active={filter.tags.length > 0} icon={<TagIcon className="size-4" />} onClick={() => setPicker("tags")} dropdown hidden={filter.excludeTags.length}>
          {filter.tags.length ? filter.tags.map((id) => tagMap.get(id)?.name).filter(Boolean).join(", ") : t("documents.tags")}
        </Chip>
        <Chip active={!!filter.correspondent} icon={<Building2 className="size-4" />} onClick={() => setPicker("corr")} dropdown hidden={filter.excludeCorrespondents.length}>
          {filter.correspondent ? corrMap.get(filter.correspondent) : t("documents.correspondent")}
        </Chip>
        <Chip active={!!filter.documentType} icon={<FileStack className="size-4" />} onClick={() => setPicker("type")} dropdown hidden={filter.excludeTypes.length}>
          {filter.documentType ? typeMap.get(filter.documentType) : t("documents.type")}
        </Chip>
        {!filter.query && !asTable && (
          <Chip icon={<ArrowDownUp className="size-4" />} onClick={() => setPicker("sort")} dropdown>
            {t(sortLabels[filter.ordering])}
          </Chip>
        )}
        {active ? (
          <button
            onClick={() =>
              (setQuery(""),
              resetFilter({
                ...emptyFilter,
                ordering: filter.ordering,
                excludeTags: hidden.defaults.tags,
                excludeCorrespondents: hidden.defaults.correspondents,
                excludeTypes: hidden.defaults.types,
              }))
            }
            className="shrink-0 px-2 text-[13.5px] font-semibold text-accent"
          >
            {t("documents.reset")}
          </button>
        ) : null}
      </div>

      {!isDefaultHidden && (
        <div className="-mt-2 mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
          <EyeOff className="size-4 shrink-0 text-subtle" />
          <span className="min-w-0">{excluded > 0 ? t("documents.hiddenChanged", { n: String(excluded) }) : t("documents.hiddenNone")}</span>
          {!isDefaultHidden && (
            <button
              className="font-semibold text-accent"
              onClick={() => hidden.save({ tags: filter.excludeTags, correspondents: filter.excludeCorrespondents, types: filter.excludeTypes })}
            >
              {excluded > 0 ? t("documents.saveHidden") : t("documents.clearHiddenDefault")}
            </button>
          )}
          {!isDefaultHidden && hasDefaults && (
            <button
              className="font-semibold text-accent"
              onClick={() => resetFilter({ excludeTags: hidden.defaults.tags, excludeCorrespondents: hidden.defaults.correspondents, excludeTypes: hidden.defaults.types })}
            >
              {t("documents.restoreHidden")}
            </button>
          )}
        </div>
      )}

      {docs.isError ? (
        <Notice tone="danger">{errorMessage(t, docs.error)}</Notice>
      ) : docs.isLoading ? (
        <Grid>
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i}>
              <div className="aspect-[3/4] animate-pulse rounded-2xl bg-surface-2" />
              <div className="mt-2 h-4 w-3/4 animate-pulse rounded bg-surface-2" />
            </div>
          ))}
        </Grid>
      ) : items.length === 0 ? (
        <Card className="px-6 py-14 text-center text-[14.5px] text-muted">
          {active ? t("documents.noResults") : t("documents.empty")}
          {filter.query && !includeHidden && excluded > 0 && (
            <button className="mt-3 block w-full font-semibold text-accent" onClick={() => setSearchHidden(true)}>
              {t("documents.searchHiddenToo")}
            </button>
          )}
        </Card>
      ) : asTable ? (
        <DocTable items={items} tagMap={tagMap} corrMap={corrMap} typeMap={typeMap} ordering={filter.query ? null : filter.ordering} onOrdering={(o) => setFilter({ ordering: o })} />
      ) : (
        <Grid>
          {items.map((d) => (
            <DocCard key={d.id} doc={d} tagMap={tagMap} correspondent={d.correspondent ? corrMap.get(d.correspondent) : undefined} />
          ))}
        </Grid>
      )}
      <div ref={sentinel} className="h-10" />
      {docs.isFetchingNextPage && <Spinner className="mx-auto" />}

      <button
        onClick={() => fileInput.current?.click()}
        className="fixed right-5 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-20 flex size-14 items-center justify-center rounded-full text-white shadow-[0_14px_30px_-10px_var(--svc-paperless)] active:scale-95 md:hidden"
        style={{ background: `linear-gradient(135deg, color-mix(in oklab, ${serviceColor.paperless} 75%, white), ${serviceColor.paperless})` }}
        aria-label={t("documents.upload")}
      >
        <Plus className="size-7" />
      </button>

      {meta.data && picker && (
        <FilterPicker
          kind={picker}
          meta={meta.data}
          filter={filter}
          onChange={(p) => setFilter(p)}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}

const excludedCount = (f: Required<Pick<DocFilter, "excludeTags" | "excludeCorrespondents" | "excludeTypes">>) =>
  f.excludeTags.length + f.excludeCorrespondents.length + f.excludeTypes.length;

const sortLabels: Record<DocFilter["ordering"], MessageKey> = {
  "-created": "documents.sortNewest",
  created: "documents.sortOldest",
  "-added": "documents.sortAdded",
  added: "documents.sortAddedOld",
  title: "documents.sortTitle",
  "-title": "documents.sortTitleDesc",
};

export function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{children}</div>;
}

function Chip({
  active,
  icon,
  children,
  onClick,
  dropdown,
  hidden,
}: {
  active?: boolean;
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
  dropdown?: boolean;
  /** Number of hidden entries of this kind, shown as a small badge. */
  hidden?: number;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex h-9 max-w-[220px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold transition",
        active ? "border-transparent bg-fg text-bg" : "border-line bg-surface text-muted hover:text-fg",
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
      {hidden ? (
        <span className={cn("flex shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[11.5px]", active ? "bg-bg/20" : "bg-surface-2 text-fg")}>
          <EyeOff className="size-3" />
          {hidden}
        </span>
      ) : null}
      {dropdown && <ChevronDown className="size-3.5 shrink-0 opacity-70" />}
    </button>
  );
}

export function TagPill({ tag }: { tag: PTag }) {
  return (
    <span className="inline-block max-w-full truncate rounded-full px-2 py-0.5 align-middle text-[11px] font-semibold" style={{ background: tag.color, color: tag.textColor }}>
      {tag.name}
    </span>
  );
}

export function DocCard({ doc, tagMap, correspondent }: { doc: PDoc; tagMap: Map<number, PTag>; correspondent?: string }) {
  const { locale } = useT();
  const [failed, setFailed] = useState(false);
  return (
    <Link to={`/documents/${doc.id}`} className="group block min-w-0">
      <div className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-line bg-surface-2 shadow-card transition group-hover:-translate-y-0.5 group-active:scale-[0.98]">
        {!failed ? (
          <img src={thumbUrl(doc.id)} alt="" loading="lazy" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover object-top" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-subtle">
            <FileStack className="size-10" />
          </div>
        )}
        {doc.tags.length > 0 && (
          <div className="absolute inset-x-2 bottom-2 flex flex-wrap gap-1">
            {doc.tags.slice(0, 3).map((id) => {
              const tag = tagMap.get(id);
              return tag ? <TagPill key={id} tag={tag} /> : null;
            })}
          </div>
        )}
      </div>
      <div className="mt-2 line-clamp-2 text-[14px] leading-snug font-semibold">{doc.title}</div>
      <div className="truncate text-[12px] text-subtle">
        {[correspondent, doc.created && dateText(new Date(doc.created), locale, { day: "numeric", month: "short", year: "numeric" })]
          .filter(Boolean)
          .join(" · ")}
      </div>
      {doc.highlight && <div className="mt-1 line-clamp-2 text-[12px] text-muted">{doc.highlight}</div>}
    </Link>
  );
}

function FilterPicker({
  kind,
  meta,
  filter,
  onChange,
  onClose,
}: {
  kind: "tags" | "corr" | "type" | "sort";
  meta: PMeta;
  filter: DocFilter;
  onChange: (p: Partial<DocFilter>) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const [q, setQ] = useState("");
  if (kind === "sort") {
    return (
      <Modal open onClose={onClose} title={t("files.sort")}>
        <div className="overflow-hidden rounded-2xl border border-line">
          {(Object.keys(sortLabels) as DocFilter["ordering"][]).map((o, i) => (
            <button
              key={o}
              onClick={() => (onChange({ ordering: o }), onClose())}
              className={cn("flex h-12 w-full items-center justify-between px-4 text-[15px] font-medium hover:bg-surface-2", i > 0 && "border-t border-line")}
            >
              {t(sortLabels[o])}
              {filter.ordering === o && <Check className="size-4 text-accent" />}
            </button>
          ))}
        </div>
      </Modal>
    );
  }
  const list = kind === "tags" ? meta.tags : kind === "corr" ? meta.correspondents : meta.documentTypes;
  const selected = (id: number) => (kind === "tags" ? filter.tags.includes(id) : kind === "corr" ? filter.correspondent === id : filter.documentType === id);
  const exKey = kind === "tags" ? "excludeTags" : kind === "corr" ? "excludeCorrespondents" : "excludeTypes";
  const exList = filter[exKey] ?? [];
  const isExcluded = (id: number) => exList.includes(id);
  // Showing and hiding the same entry contradict each other, so choosing one drops the other.
  const withoutEx = (id: number) => ({ [exKey]: exList.filter((x) => x !== id) });
  const toggle = (id: number) => {
    if (kind === "tags") onChange({ tags: selected(id) ? filter.tags.filter((x) => x !== id) : [...filter.tags, id], ...withoutEx(id) });
    else if (kind === "corr") (onChange({ correspondent: selected(id) ? null : id, ...withoutEx(id) }), onClose());
    else (onChange({ documentType: selected(id) ? null : id, ...withoutEx(id) }), onClose());
  };
  const toggleHidden = (id: number) => {
    const next = isExcluded(id) ? exList.filter((x) => x !== id) : [...exList, id];
    const p: Partial<DocFilter> = { [exKey]: next };
    if (!isExcluded(id) && selected(id)) {
      if (kind === "tags") p.tags = filter.tags.filter((x) => x !== id);
      else if (kind === "corr") p.correspondent = null;
      else p.documentType = null;
    }
    onChange(p);
  };
  const shown = list.filter((x) => x.name.toLowerCase().includes(q.toLowerCase()));
  const title = kind === "tags" ? t("documents.tags") : kind === "corr" ? t("documents.correspondent") : t("documents.type");
  return (
    <Modal open onClose={onClose} title={title}>
      <p className="mb-3 flex items-center gap-1.5 text-[13px] text-muted">
        <EyeOff className="size-3.5 shrink-0" />
        {t("documents.hideHint")}
      </p>
      {list.length > 8 && <Input className="mb-3" placeholder={t("files.filter")} value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="no-scrollbar max-h-[55vh] overflow-y-auto rounded-2xl border border-line">
        {shown.map((x, i) => (
          <div key={x.id} className={cn("flex h-12 w-full items-center hover:bg-surface-2", i > 0 && "border-t border-line")}>
            <button onClick={() => toggle(x.id)} className="flex h-full min-w-0 flex-1 items-center gap-3 pl-4 text-left">
              {"color" in x && <span className={cn("size-3 shrink-0 rounded-full", isExcluded(x.id) && "opacity-40")} style={{ background: (x as PTag).color }} />}
              <span className={cn("min-w-0 flex-1 truncate text-[15px] font-medium", isExcluded(x.id) && "text-subtle line-through")}>{x.name}</span>
              <span className="text-[12.5px] text-subtle">{x.count}</span>
              <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-md border", selected(x.id) ? "border-accent bg-accent text-white" : "border-line-strong")}>
                {selected(x.id) && <Check className="size-3.5" />}
              </span>
            </button>
            <button
              onClick={() => toggleHidden(x.id)}
              aria-label={isExcluded(x.id) ? t("documents.unhide") : t("documents.hide")}
              aria-pressed={isExcluded(x.id)}
              title={isExcluded(x.id) ? t("documents.unhide") : t("documents.hide")}
              className={cn(
                "mx-2 flex size-9 shrink-0 items-center justify-center rounded-lg transition",
                isExcluded(x.id) ? "bg-fg text-bg" : "text-subtle hover:bg-surface hover:text-fg",
              )}
            >
              <EyeOff className="size-4" />
            </button>
          </div>
        ))}
        {shown.length === 0 && <div className="p-6 text-center text-[14px] text-subtle">{t("files.noResults")}</div>}
      </div>
      <div className="mt-4 flex justify-end">
        <Button variant="primary" onClick={onClose}>
          {t("common.close")}
        </Button>
      </div>
    </Modal>
  );
}

// ---- Desktop table -------------------------------------------------------------------------

/** Header sort maps onto Paperless' server-side ordering, so it covers all documents, not just the loaded ones. */
const orderFor: Record<string, [DocFilter["ordering"], DocFilter["ordering"]]> = {
  title: ["title", "-title"],
  created: ["created", "-created"],
  added: ["added", "-added"],
};

export function DocTable({
  items,
  tagMap,
  corrMap,
  typeMap,
  ordering,
  onOrdering,
}: {
  items: PDoc[];
  tagMap: Map<number, PTag>;
  corrMap: Map<number, string>;
  typeMap: Map<number, string>;
  ordering: DocFilter["ordering"] | null;
  onOrdering: (o: DocFilter["ordering"]) => void;
}) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const date = (v: string) => (v ? dateText(new Date(v), locale, { day: "numeric", month: "short", year: "numeric" }) : "");
  const defs: Column<PDoc>[] = [
    {
      id: "title",
      label: t("table.title"),
      width: "minmax(16rem,1fr)",
      sort: "title",
      required: true,
      render: (d) => (
        <span className="flex min-w-0 items-center gap-3">
          <span className="relative h-9 w-7 shrink-0 overflow-hidden rounded-md border border-line bg-surface-2">
            <img src={thumbUrl(d.id)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover object-top" />
          </span>
          <span className="truncate text-[14px] font-medium text-fg">{d.title}</span>
        </span>
      ),
    },
    { id: "corr", label: t("documents.correspondent"), width: "minmax(8rem,0.55fr)", render: (d) => (d.correspondent && corrMap.get(d.correspondent)) || dash },
    { id: "type", label: t("documents.type"), width: "minmax(7rem,0.4fr)", render: (d) => (d.documentType && typeMap.get(d.documentType)) || dash },
    {
      id: "tags",
      label: t("documents.tags"),
      width: "minmax(9rem,0.7fr)",
      render: (d) => {
        const tags = d.tags.map((x) => tagMap.get(x)).filter(Boolean);
        return tags.length ? <span className="flex flex-wrap gap-1 overflow-hidden">{tags.slice(0, 3).map((x) => <TagPill key={x!.id} tag={x!} />)}</span> : dash;
      },
    },
    { id: "created", label: t("table.date"), width: "8.5rem", align: "right", sort: "created", render: (d) => date(d.created) || dash },
    { id: "added", label: t("table.added"), width: "8.5rem", align: "right", sort: "added", defaultVisible: false, render: (d) => date(d.added) || dash },
    { id: "pages", label: t("table.pages"), width: "5rem", align: "right", defaultVisible: false, render: (d) => d.pageCount || dash },
    { id: "asn", label: t("table.asn"), width: "5rem", align: "right", defaultVisible: false, render: (d) => d.asn ?? dash },
    { id: "file", label: t("table.originalName"), width: "minmax(8rem,0.5fr)", defaultVisible: false, render: (d) => <span className="block truncate">{d.originalName || "–"}</span> },
  ];
  const table = useTableColumns("documents", defs);
  const current = ordering ? Object.entries(orderFor).find(([, v]) => v.includes(ordering)) : undefined;
  return (
    <Card className="overflow-hidden">
      <TableHead
        table={table}
        sort={
          ordering
            ? {
                key: current?.[0] ?? "",
                dir: current && current[1][0] === ordering ? 1 : -1,
                onSort: (k) => {
                  const [asc, desc] = orderFor[k];
                  // Dates start newest first, the title A–Z.
                  onOrdering(current?.[0] === k ? (ordering === asc ? desc : asc) : k === "title" ? asc : desc);
                },
              }
            : undefined
        }
      />
      {items.map((d, i) => (
        <div
          key={d.id}
          onClick={() => navigate(`/documents/${d.id}`)}
          style={{ gridTemplateColumns: table.template }}
          className={cn("grid h-12 cursor-pointer items-center pr-1 transition hover:bg-surface-2", i > 0 && "border-t border-line")}
        >
          <div />
          <TableCells table={table} row={d} />
          <div />
        </div>
      ))}
    </Card>
  );
}

