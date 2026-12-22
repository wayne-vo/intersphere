import { dateText } from "@/lib/intl";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, ChevronRight, FileText, FolderClosed, Pencil } from "lucide-react";
import { useConnections } from "@/lib/api";
import { tileStyle, useAreas } from "@/lib/areas";
import { folderRoute, useFolder, type FileEntry } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { emptyFilter, thumbUrl, useDocuments, usePaperlessMeta, type PDoc } from "@/lib/paperless";
import { thumb, useAlbum } from "@/lib/photos";
import { AreaEditor } from "@/components/areas/AreaDialogs";
import { PinButton } from "@/components/PinButton";
import { useAreaSubtitle } from "@/components/areas/useAreaSubtitle";
import { FileIcon } from "@/components/files/FileThumb";
import { useIsDesktop } from "@/components/files/FileCollection";
import { dash, MobileSortHead, TableCells, TableHead, useTableColumns, type Column } from "@/components/DataTable";
import { TagPill } from "@/pages/documents/DocumentsPage";
import { useFileController } from "@/components/files/useFileController";
import { ServiceIcon } from "@/components/ServiceIcon";
import { Button, Card, Notice, Segmented, Spinner, cn } from "@/components/ui";

type Filter = "all" | "docs" | "files";

const linkButton =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-3 text-[13px] font-semibold transition hover:border-line-strong";

type Item =
  | { kind: "folder"; key: string; entry: FileEntry }
  | { kind: "doc"; key: string; doc: PDoc; date: number }
  | { kind: "file"; key: string; entry: FileEntry; date: number };

export function AreaPage() {
  const { id = "" } = useParams();
  const { t, locale } = useT();
  const navigate = useNavigate();
  const areas = useAreas();
  const area = areas.data?.find((a) => a.id === id);
  const subtitle = useAreaSubtitle();
  const [editing, setEditing] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const desktop = useIsDesktop();
  const [sortKey, setSortKey] = useState("date");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  const connections = useConnections();
  const connected = (s: string) => !!connections.data?.find((c) => c.service === s && c.connected);

  const tagId = area?.paperlessTag ?? null;
  const hasDocs = !!tagId && connected("paperless");
  const hasFiles = !!area?.ncPath && connected("nextcloud");
  const hasPhotos = !!area?.immichAlbum && connected("immich");

  const docs = useDocuments({ ...emptyFilter, tags: tagId ? [tagId] : [] }, hasDocs, 100);
  const folder = useFolder(area?.ncPath ?? "/", hasFiles);
  const album = useAlbum(area?.immichAlbum ?? "", hasPhotos);
  const meta = usePaperlessMeta(hasDocs);
  const ctl = useFileController();

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const entries = hasFiles ? (folder.data?.items ?? []) : [];
    if (filter !== "docs") {
      for (const e of entries.filter((x) => x.type === "dir").sort((a, b) => a.name.localeCompare(b.name, locale)))
        out.push({ kind: "folder", key: `d:${e.path}`, entry: e });
    }
    const dated: Item[] = [];
    if (filter !== "files" && hasDocs)
      for (const d of docs.data?.pages.flatMap((p) => p.results) ?? []) dated.push({ kind: "doc", key: `p:${d.id}`, doc: d, date: Date.parse(d.created) || 0 });
    if (filter !== "docs")
      for (const e of entries.filter((x) => x.type === "file")) dated.push({ kind: "file", key: `f:${e.path}`, entry: e, date: e.mtime });
    dated.sort((a, b) => ("date" in b ? b.date : 0) - ("date" in a ? a.date : 0));
    return [...out, ...dated];
  }, [hasFiles, hasDocs, folder.data, docs.data, filter, locale]);
  const areaSort = {
    key: sortKey,
    dir: sortDir,
    onSort: (k: string) => (k === sortKey ? setSortDir(sortDir === 1 ? -1 : 1) : (setSortKey(k), setSortDir(k === "name" || k === "corr" || k === "source" ? 1 : -1))),
  };
  // The phone list sorts the same way as the table (the table sorts on its own).
  const phoneItems = useMemo(
    () => (desktop ? items : sortItems(items, { key: sortKey, dir: sortDir }, locale, (id) => (id ? meta.data?.correspondents.find((c) => c.id === id)?.name : undefined))),
    [desktop, items, sortKey, sortDir, locale, meta.data],
  );

  if (areas.isLoading) return <Spinner />;
  if (!area) {
    return (
      <div className="space-y-4">
        <Notice tone="danger">{t("areas.notFound")}</Notice>
        <Button onClick={() => navigate("/")}>{t("nav.today")}</Button>
      </div>
    );
  }

  const fileList = (folder.data?.items ?? []).filter((e) => e.type === "file");
  const correspondent = (id: number | null) => (id ? meta.data?.correspondents.find((c) => c.id === id)?.name : undefined);
  const loading = (hasDocs && docs.isLoading) || (hasFiles && folder.isLoading);
  const docCount = docs.data?.pages[0]?.count ?? 0;
  const style = tileStyle(area.color);

  return (
    <div className="space-y-6">
      <header style={style} className="relative overflow-hidden rounded-[30px] p-5 shadow-card sm:p-7">
        <span aria-hidden className="pointer-events-none absolute -top-16 -right-10 size-56 rounded-full border-[18px] border-current opacity-[0.08]" />
        <div className="relative flex items-center justify-between gap-3">
          <Link to="/" className="inline-flex items-center gap-1 text-[14px] font-semibold opacity-80 hover:opacity-100">
            <ArrowLeft className="size-4" />
            {t("nav.today")}
          </Link>
          <div className="flex items-center gap-2">
            <PinButton spec={{ kind: "area", target: area.id, label: area.name }} className="rounded-full bg-white/20 p-1.5 text-white backdrop-blur hover:bg-white/30 hover:text-white [&>svg]:size-4" />
            <button
              onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1.5 text-[13px] font-semibold backdrop-blur hover:bg-white/30"
            >
              <Pencil className="size-3.5" />
              {t("areas.edit")}
            </button>
          </div>
        </div>
        <h1 className="relative mt-8 font-display text-[34px] leading-none font-extrabold tracking-tight sm:text-[42px]">{area.name}</h1>
        <p className="relative mt-2 text-[14px] font-medium opacity-80">{subtitle(area) || " "}</p>
      </header>

      {!hasDocs && !hasFiles && !hasPhotos && <Notice tone="info">{t("areas.emptyLinks")}</Notice>}

      {hasPhotos && album.data && album.data.assets.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-display text-[17px] font-bold">{t("nav.photos")}</h2>
            <Link to={`/photos/albums/${area.immichAlbum}`} className="flex items-center gap-0.5 text-[14px] font-semibold text-accent">
              {t("today.all")} <ChevronRight className="size-4" />
            </Link>
          </div>
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            {album.data.assets.slice(0, 18).map((a) => (
              <Link key={a.id} to={`/photos/albums/${area.immichAlbum}`} className="size-24 shrink-0 overflow-hidden rounded-2xl bg-surface-2 sm:size-28">
                <img src={thumb(a.id)} alt="" loading="lazy" className="size-full object-cover" />
              </Link>
            ))}
          </div>
        </div>
      )}

      {hasDocs && hasFiles && (
        <Segmented<Filter>
          className="w-full sm:w-auto"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: t("areas.filterAll") },
            { value: "docs", label: t("nav.documents") },
            { value: "files", label: t("nav.files") },
          ]}
        />
      )}

      {(hasDocs || hasFiles) && (
        <Card className="overflow-hidden">
          {loading ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : items.length === 0 ? (
            <p className="px-5 py-10 text-center text-[14px] text-muted">{t("areas.emptyItems")}</p>
          ) : desktop ? (
            <AreaTable
              items={items}
              tagId={tagId}
              sort={areaSort}
              onOpen={(it) =>
                it.kind === "doc" ? navigate(`/documents/${it.doc.id}`) : it.kind === "folder" ? navigate(folderRoute(it.entry.path)) : ctl.open(it.entry, fileList)
              }
            />
          ) : (
            <>
              <MobileSortHead
                options={[
                  { key: "name", label: t("files.sortName") },
                  { key: "date", label: t("table.date") },
                ]}
                sort={areaSort}
              />
              <ul className="divide-y divide-line">
                {phoneItems.map((it) => {
                  if (it.kind === "doc") {
                    const d = it.doc;
                    return (
                      <li key={it.key}>
                        <Link to={`/documents/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                          <span className="relative h-12 w-10 shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2">
                            <img src={thumbUrl(d.id)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover object-top" />
                          </span>
                          <Row
                            title={d.title}
                            sub={[correspondent(d.correspondent), d.created && dateText(new Date(d.created), locale, { day: "numeric", month: "short", year: "numeric" })]
                              .filter(Boolean)
                              .join(" · ")}
                            service="paperless"
                          />
                        </Link>
                      </li>
                    );
                  }
                  const e = it.entry;
                  const sub =
                    it.kind === "folder"
                      ? formatBytes(e.size, locale)
                      : [dateText(new Date(e.mtime), locale, { day: "numeric", month: "short", year: "numeric" }), formatBytes(e.size, locale)].join(" · ");
                  return (
                    <li key={it.key}>
                      <button
                        onClick={() => (it.kind === "folder" ? navigate(folderRoute(e.path)) : ctl.open(e, fileList))}
                        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-2"
                      >
                        <FileIcon entry={e} className="h-12 w-10" />
                        <Row title={e.name} sub={sub} service="nextcloud" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {hasDocs && filter !== "files" && docs.hasNextPage && (
            <div className="border-t border-line p-3 text-center">
              <Button size="sm" variant="ghost" loading={docs.isFetchingNextPage} onClick={() => docs.fetchNextPage()}>
                {t("areas.moreDocs", { n: docCount - (docs.data?.pages.flatMap((p) => p.results).length ?? 0) })}
              </Button>
            </div>
          )}
        </Card>
      )}

      {(hasDocs || hasFiles) && (
        <div className="flex flex-wrap gap-2">
          {hasDocs && (
            <Link to={`/documents?tags=${tagId}`} className={linkButton}>
              <FileText className="size-4" />
              {t("areas.openDocuments")}
            </Link>
          )}
          {hasFiles && (
            <Link to={folderRoute(area.ncPath!)} className={linkButton}>
              <FolderClosed className="size-4" />
              {t("areas.openFolder")}
            </Link>
          )}
        </div>
      )}

      {editing && <AreaEditor area={area} onClose={() => setEditing(false)} />}
      {ctl.elements}
    </div>
  );
}

function Row({ title, sub, service }: { title: string; sub: string; service: "paperless" | "nextcloud" }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14.5px] font-semibold">{title}</span>
        <span className="block truncate text-[12.5px] text-subtle">{sub}</span>
      </span>
      {/* The only hint where something lives – deliberately small. */}
      <ServiceIcon service={service} size="sm" className={cn("size-6 rounded-lg opacity-70 [&>svg]:size-3.5")} />
    </>
  );
}

// ---- Desktop table -------------------------------------------------------------------------

function itemName(it: Item) {
  return it.kind === "doc" ? it.doc.title : it.entry.name;
}
function itemDate(it: Item) {
  return it.kind === "doc" ? Date.parse(it.doc.created) || 0 : it.entry.mtime;
}

/** Folders stay on top; everything else follows the chosen column. Shared by the table and the phone list. */
function sortItems(items: Item[], sort: { key: string; dir: 1 | -1 }, locale: string, corr: (id: number | null) => string | undefined) {
  const folders = items.filter((i) => i.kind === "folder");
  const rest = items.filter((i) => i.kind !== "folder");
  if (sort.key === "name") folders.sort((a, b) => itemName(a).localeCompare(itemName(b), locale, { numeric: true }) * sort.dir);
  const val = (it: Item): string | number => {
    switch (sort.key) {
      case "name":
        return itemName(it).toLocaleLowerCase(locale);
      case "corr":
        return (it.kind === "doc" && corr(it.doc.correspondent)?.toLocaleLowerCase(locale)) || "\uffff";
      case "added":
        return it.kind === "doc" ? Date.parse(it.doc.added) || 0 : 0;
      case "size":
        return it.kind === "doc" ? -1 : it.entry.size;
      case "source":
        return it.kind;
      default:
        return itemDate(it);
    }
  };
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  rest.sort((a, b) => {
    const x = val(a);
    const y = val(b);
    const c = typeof x === "string" && typeof y === "string" ? collator.compare(x, y) : x < y ? -1 : x > y ? 1 : 0;
    return c * sort.dir;
  });
  return [...folders, ...rest];
}

function AreaTable({
  items,
  tagId,
  sort,
  onOpen,
}: {
  items: Item[];
  tagId: number | null;
  sort: { key: string; dir: 1 | -1; onSort: (k: string) => void };
  onOpen: (it: Item) => void;
}) {
  const { t, locale } = useT();
  const meta = usePaperlessMeta(true);
  const tagMap = useMemo(() => new Map(meta.data?.tags.map((x) => [x.id, x])), [meta.data]);
  const corr = (id: number | null) => (id ? meta.data?.correspondents.find((c) => c.id === id)?.name : undefined);
  const type = (id: number | null) => (id ? meta.data?.documentTypes.find((c) => c.id === id)?.name : undefined);
  const date = (ts: number) => (ts ? dateText(new Date(ts), locale, { day: "numeric", month: "short", year: "numeric" }) : "");

  const defs: Column<Item>[] = [
    {
      id: "name",
      label: t("table.name"),
      width: "minmax(16rem,1fr)",
      sort: "name",
      required: true,
      render: (it) => (
        <span className="flex min-w-0 items-center gap-3">
          {it.kind === "doc" ? (
            <span className="relative h-9 w-7 shrink-0 overflow-hidden rounded-md border border-line bg-surface-2">
              <img src={thumbUrl(it.doc.id)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover object-top" />
            </span>
          ) : (
            <FileIcon entry={it.entry} className="size-8 rounded-lg" />
          )}
          <span className="truncate text-[14px] font-medium text-fg">{itemName(it)}</span>
        </span>
      ),
    },
    { id: "corr", label: t("documents.correspondent"), width: "minmax(8rem,0.55fr)", sort: "corr", render: (it) => (it.kind === "doc" && corr(it.doc.correspondent)) || dash },
    { id: "type", label: t("documents.type"), width: "minmax(7rem,0.4fr)", defaultVisible: false, render: (it) => (it.kind === "doc" && type(it.doc.documentType)) || dash },
    {
      id: "tags",
      label: t("documents.tags"),
      width: "minmax(8rem,0.6fr)",
      render: (it) => {
        if (it.kind !== "doc") return dash;
        // The area's own tag is implied; show the others.
        const tags = it.doc.tags.filter((x) => x !== tagId).map((x) => tagMap.get(x)).filter(Boolean);
        return tags.length ? <span className="flex flex-wrap gap-1 overflow-hidden">{tags.slice(0, 3).map((x) => <TagPill key={x!.id} tag={x!} />)}</span> : dash;
      },
    },
    { id: "date", label: t("table.date"), width: "8.5rem", align: "right", sort: "date", render: (it) => date(itemDate(it)) || dash },
    { id: "added", label: t("table.added"), width: "8.5rem", align: "right", sort: "added", defaultVisible: false, render: (it) => (it.kind === "doc" ? date(Date.parse(it.doc.added)) : dash) },
    { id: "size", label: t("files.sortSize"), width: "6.5rem", align: "right", sort: "size", defaultVisible: false, render: (it) => (it.kind !== "doc" ? formatBytes(it.entry.size, locale) : dash) },
    { id: "pages", label: t("table.pages"), width: "5rem", align: "right", defaultVisible: false, render: (it) => (it.kind === "doc" && it.doc.pageCount) || dash },
    {
      id: "source",
      label: t("table.source"),
      width: "8rem",
      sort: "source",
      render: (it) => (
        <span className="flex items-center gap-1.5">
          <ServiceIcon service={it.kind === "doc" ? "paperless" : "nextcloud"} size="sm" className="size-5 rounded-md [&>svg]:size-3" />
          {it.kind === "doc" ? t("nav.documents") : t("nav.files")}
        </span>
      ),
    },
  ];
  const table = useTableColumns("area", defs);

  const sorted = useMemo(() => sortItems(items, sort, locale, corr), [items, sort.key, sort.dir, locale, meta.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <TableHead table={table} sort={sort} />
      {sorted.map((it, i) => (
        <div
          key={it.key}
          onClick={() => onOpen(it)}
          style={{ gridTemplateColumns: table.template }}
          className={cn("grid h-12 cursor-pointer items-center pr-1 transition hover:bg-surface-2", i > 0 && "border-t border-line")}
        >
          <div />
          <TableCells table={table} row={it} />
          <div />
        </div>
      ))}
    </div>
  );
}

