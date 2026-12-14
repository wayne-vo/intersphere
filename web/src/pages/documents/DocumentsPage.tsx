import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowDownUp, Building2, Check, ChevronDown, FileStack, Inbox, Plus, Search, Tag as TagIcon, X } from "lucide-react";
import { useConnections } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT, type MessageKey } from "@/lib/i18n";
import { emptyFilter, thumbUrl, useDocuments, usePaperlessMeta, type DocFilter, type PDoc, type PMeta, type PTag } from "@/lib/paperless";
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

/** Filter state lives in the URL so the back button and links work. */
function useFilter(): [DocFilter, (f: Partial<DocFilter>) => void] {
  const [params, setParams] = useSearchParams();
  const filter: DocFilter = {
    query: params.get("q") ?? "",
    tags: (params.get("tags") ?? "").split(",").filter(Boolean).map(Number),
    correspondent: params.get("corr") ? Number(params.get("corr")) : null,
    documentType: params.get("type") ? Number(params.get("type")) : null,
    inbox: params.get("inbox") === "1",
    ordering: (params.get("sort") as DocFilter["ordering"]) ?? emptyFilter.ordering,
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
    setParams(next, { replace: true });
  };
  return [filter, update];
}

function DocumentsInner() {
  const { t, locale } = useT();
  const [filter, setFilter] = useFilter();
  const [query, setQuery] = useState(filter.query);
  const meta = usePaperlessMeta();
  const docs = useDocuments(filter);
  const { send } = usePaperlessUpload();
  const fileInput = useRef<HTMLInputElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [picker, setPicker] = useState<null | "tags" | "corr" | "type" | "sort">(null);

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
  const active = filter.tags.length || filter.correspondent || filter.documentType || filter.inbox || filter.query;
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
        <div className="hidden md:block">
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
        {query && (
          <button onClick={() => (setQuery(""), setFilter({ query: "" }))} aria-label={t("common.close")}>
            <X className="size-4 text-subtle" />
          </button>
        )}
      </label>

      <div className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <Chip active={filter.inbox} icon={<Inbox className="size-4" />} onClick={() => setFilter({ inbox: !filter.inbox })}>
          {t("documents.inbox")}
        </Chip>
        <Chip active={filter.tags.length > 0} icon={<TagIcon className="size-4" />} onClick={() => setPicker("tags")} dropdown>
          {filter.tags.length ? filter.tags.map((id) => tagMap.get(id)?.name).filter(Boolean).join(", ") : t("documents.tags")}
        </Chip>
        <Chip active={!!filter.correspondent} icon={<Building2 className="size-4" />} onClick={() => setPicker("corr")} dropdown>
          {filter.correspondent ? corrMap.get(filter.correspondent) : t("documents.correspondent")}
        </Chip>
        <Chip active={!!filter.documentType} icon={<FileStack className="size-4" />} onClick={() => setPicker("type")} dropdown>
          {filter.documentType ? typeMap.get(filter.documentType) : t("documents.type")}
        </Chip>
        {!filter.query && (
          <Chip icon={<ArrowDownUp className="size-4" />} onClick={() => setPicker("sort")} dropdown>
            {t(sortLabels[filter.ordering])}
          </Chip>
        )}
        {active ? (
          <button onClick={() => (setQuery(""), setFilter({ ...emptyFilter, ordering: filter.ordering }))} className="shrink-0 px-2 text-[13.5px] font-semibold text-accent">
            {t("documents.reset")}
          </button>
        ) : null}
      </div>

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
        <Card className="px-6 py-14 text-center text-[14.5px] text-muted">{active ? t("documents.noResults") : t("documents.empty")}</Card>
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
        className="fixed right-5 bottom-[calc(env(safe-area-inset-bottom)+6.4rem)] z-20 flex size-14 items-center justify-center rounded-full text-white shadow-[0_14px_30px_-10px_var(--svc-paperless)] active:scale-95 md:hidden"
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

const sortLabels: Record<DocFilter["ordering"], MessageKey> = {
  "-created": "documents.sortNewest",
  created: "documents.sortOldest",
  "-added": "documents.sortAdded",
  title: "documents.sortTitle",
};

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{children}</div>;
}

function Chip({ active, icon, children, onClick, dropdown }: { active?: boolean; icon: React.ReactNode; children: React.ReactNode; onClick: () => void; dropdown?: boolean }) {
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
      {dropdown && <ChevronDown className="size-3.5 shrink-0 opacity-70" />}
    </button>
  );
}

export function TagPill({ tag }: { tag: PTag }) {
  return (
    <span className="inline-flex max-w-full items-center truncate rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: tag.color, color: tag.textColor }}>
      {tag.name}
    </span>
  );
}

function DocCard({ doc, tagMap, correspondent }: { doc: PDoc; tagMap: Map<number, PTag>; correspondent?: string }) {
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
        {[correspondent, doc.created && new Date(doc.created).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })]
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
  const toggle = (id: number) => {
    if (kind === "tags") onChange({ tags: selected(id) ? filter.tags.filter((x) => x !== id) : [...filter.tags, id] });
    else if (kind === "corr") (onChange({ correspondent: selected(id) ? null : id }), onClose());
    else (onChange({ documentType: selected(id) ? null : id }), onClose());
  };
  const shown = list.filter((x) => x.name.toLowerCase().includes(q.toLowerCase()));
  const title = kind === "tags" ? t("documents.tags") : kind === "corr" ? t("documents.correspondent") : t("documents.type");
  return (
    <Modal open onClose={onClose} title={title}>
      {list.length > 8 && <Input className="mb-3" placeholder={t("files.filter")} value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="no-scrollbar max-h-[55vh] overflow-y-auto rounded-2xl border border-line">
        {shown.map((x, i) => (
          <button
            key={x.id}
            onClick={() => toggle(x.id)}
            className={cn("flex h-12 w-full items-center gap-3 px-4 text-left hover:bg-surface-2", i > 0 && "border-t border-line")}
          >
            {"color" in x && <span className="size-3 shrink-0 rounded-full" style={{ background: (x as PTag).color }} />}
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{x.name}</span>
            <span className="text-[12.5px] text-subtle">{x.count}</span>
            <span className={cn("flex size-5 items-center justify-center rounded-md border", selected(x.id) ? "border-accent bg-accent text-white" : "border-line-strong")}>
              {selected(x.id) && <Check className="size-3.5" />}
            </span>
          </button>
        ))}
        {shown.length === 0 && <div className="p-6 text-center text-[14px] text-subtle">{t("files.noResults")}</div>}
      </div>
      {kind === "tags" && (
        <div className="mt-4 flex justify-end">
          <Button variant="primary" onClick={onClose}>
            {t("common.close")}
          </Button>
        </div>
      )}
    </Modal>
  );
}
