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
import { useAreaSubtitle } from "@/components/areas/useAreaSubtitle";
import { FileIcon } from "@/components/files/FileThumb";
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
  const connections = useConnections();
  const connected = (s: string) => !!connections.data?.find((c) => c.service === s && c.connected);

  const tagId = area?.paperlessTag ?? null;
  const hasDocs = !!tagId && connected("paperless");
  const hasFiles = !!area?.ncPath && connected("nextcloud");
  const hasPhotos = !!area?.immichAlbum && connected("immich");

  const docs = useDocuments({ ...emptyFilter, tags: tagId ? [tagId] : [] }, hasDocs);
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
          <button
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1.5 text-[13px] font-semibold backdrop-blur hover:bg-white/30"
          >
            <Pencil className="size-3.5" />
            {t("areas.edit")}
          </button>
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
          ) : (
            <ul className="divide-y divide-line">
              {items.map((it) => {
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
                          sub={[correspondent(d.correspondent), d.created && new Date(d.created).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })]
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
                    : [new Date(e.mtime).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }), formatBytes(e.size, locale)].join(" · ");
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
