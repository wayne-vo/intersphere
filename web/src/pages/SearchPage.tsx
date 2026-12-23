import { dateText } from "@/lib/intl";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ChevronLeft, Search, X } from "lucide-react";
import { useConnections } from "@/lib/api";
import { folderRoute, useFileSearch } from "@/lib/files";
import { errorMessage, useT } from "@/lib/i18n";
import { emptyFilter, thumbUrl, useDocuments } from "@/lib/paperless";
import { usePaged } from "@/lib/photos";
import { ServiceIcon, type ServiceKey } from "@/components/ServiceIcon";
import { Notice, Spinner } from "@/components/ui";
import { FileCollection } from "@/components/files/FileCollection";
import { useFileController } from "@/components/files/useFileController";
import { PhotoGrid } from "@/components/photos/PhotoGrid";
import { TextMatches } from "@/components/photos/TextMatches";
import { PhotoViewer } from "@/components/photos/PhotoViewer";

export function SearchPage() {
  const { t } = useT();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const [input, setInput] = useState(q);
  const ref = useRef<HTMLInputElement>(null);
  const connections = useConnections();
  const connected = (s: string) => !!connections.data?.find((c) => c.service === s && c.connected);

  useEffect(() => ref.current?.focus(), []);
  useEffect(() => {
    const h = window.setTimeout(() => input.trim() !== q && setParams(input.trim() ? { q: input.trim() } : {}, { replace: true }), 300);
    return () => window.clearTimeout(h);
  }, [input]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = q.trim().length >= 2;

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-2">
        <button
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))}
          className="-ml-2 rounded-xl p-2 text-accent hover:bg-surface-2"
          aria-label={t("common.back")}
        >
          <ChevronLeft className="size-6" />
        </button>
        <label className="flex h-13 min-w-0 flex-1 items-center gap-3 rounded-2xl border border-line bg-surface px-4 shadow-card focus-within:border-accent focus-within:ring-4 focus-within:ring-accent-soft">
          <Search className="size-5 shrink-0 text-subtle" />
          <input
            ref={ref}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t("search.placeholder")}
            className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-subtle"
            enterKeyHint="search"
          />
          {input && (
            <button onClick={() => setInput("")} aria-label={t("common.close")}>
              <X className="size-4 text-subtle" />
            </button>
          )}
        </label>
      </div>

      {!active ? (
        <p className="px-1 text-[14.5px] text-muted">{t("search.hint")}</p>
      ) : (
        <>
          {connected("nextcloud") && <FileResults q={q} />}
          {connected("paperless") && <DocResults q={q} />}
          {connected("immich") && <PhotoResults q={q} />}
        </>
      )}
    </div>
  );
}

function Block({ service, title, more, children }: { service: ServiceKey; title: string; more?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-center gap-2.5 px-1">
        <ServiceIcon service={service} size="sm" />
        <h2 className="flex-1 font-display text-[18px] font-bold">{title}</h2>
        {more}
      </div>
      {children}
    </section>
  );
}

function FileResults({ q }: { q: string }) {
  const { t } = useT();
  const res = useFileSearch(q);
  const ctl = useFileController();
  const navigate = useNavigate();
  const items = (res.data ?? []).slice(0, 20);
  return (
    <Block service="nextcloud" title={t("nav.files")}>
      {res.isLoading ? (
        <Spinner />
      ) : res.isError ? (
        <Notice tone="danger">{errorMessage(t, res.error)}</Notice>
      ) : items.length ? (
        <FileCollection items={items} mode="list" showPath onOpen={(e) => (e.type === "dir" ? navigate(folderRoute(e.path)) : ctl.open(e, items))} onMenu={ctl.showMenu} />
      ) : (
        <p className="px-1 text-[14px] text-subtle">{t("files.noResults")}</p>
      )}
      {ctl.elements}
    </Block>
  );
}

function DocResults({ q }: { q: string }) {
  const { t, locale } = useT();
  const res = useDocuments({ ...emptyFilter, query: q });
  const items = res.data?.pages[0]?.results.slice(0, 12) ?? [];
  const count = res.data?.pages[0]?.count ?? 0;
  return (
    <Block
      service="paperless"
      title={t("nav.documents")}
      more={
        count > items.length ? (
          <Link to={`/documents?q=${encodeURIComponent(q)}`} className="text-[14px] font-semibold text-accent">
            {t("search.allN", { n: count })}
          </Link>
        ) : null
      }
    >
      {res.isLoading ? (
        <Spinner />
      ) : res.isError ? (
        <Notice tone="danger">{errorMessage(t, res.error)}</Notice>
      ) : items.length ? (
        <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {items.map((d) => (
            <Link key={d.id} to={`/documents/${d.id}`} className="group w-36 shrink-0">
              <div className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-line bg-surface-2 shadow-card transition group-hover:-translate-y-0.5">
                <img src={thumbUrl(d.id)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover object-top" />
              </div>
              <div className="mt-2 line-clamp-2 text-[13px] leading-snug font-semibold">{d.title}</div>
              <div className="text-[11.5px] text-subtle">{d.created && dateText(new Date(d.created), locale, { day: "numeric", month: "short", year: "numeric" })}</div>
            </Link>
          ))}
        </div>
      ) : (
        <p className="px-1 text-[14px] text-subtle">{t("documents.noResults")}</p>
      )}
    </Block>
  );
}

function PhotoResults({ q }: { q: string }) {
  const { t } = useT();
  const res = usePaged(["photos", "search", q], `/photos/search?q=${encodeURIComponent(q)}`);
  const items = useMemo(() => (res.data?.pages[0]?.items ?? []).slice(0, 24), [res.data]);
  const [viewer, setViewer] = useState<number | null>(null);
  return (
    <Block
      service="immich"
      title={t("nav.photos")}
      more={
        items.length >= 24 ? (
          <Link to={`/photos?q=${encodeURIComponent(q)}`} className="text-[14px] font-semibold text-accent">
            {t("today.all")}
          </Link>
        ) : null
      }
    >
      {res.isLoading ? (
        <Spinner />
      ) : res.isError ? (
        <Notice tone="danger">{errorMessage(t, res.error)}</Notice>
      ) : items.length ? (
        <div className="-mx-4 sm:mx-0">
          <PhotoGrid assets={items} onOpen={setViewer} />
        </div>
      ) : (
        <p className="px-1 text-[14px] text-subtle">{t("photos.noResults")}</p>
      )}
      <div className="-mx-4 pt-5 sm:mx-0">
        <TextMatches q={q} />
      </div>
      {viewer !== null && <PhotoViewer assets={items} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </Block>
  );
}
