import { useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowRight, ChevronRight, FilePlus2, FolderClosed, Inbox, ScanLine, Search, Settings2, Sparkles, Upload } from "lucide-react";
import { useAreas } from "@/lib/areas";
import { AreaTile } from "@/components/areas/AreaTile";
import { AreaSuggestions } from "@/components/areas/AreaDialogs";
import { useAreaSubtitle } from "@/components/areas/useAreaSubtitle";
import { useConnections, useDashboard, useMe, type Connection, type Dashboard, type ServiceName } from "@/lib/api";
import { folderRoute, useFolder, useRecent, type FileEntry } from "@/lib/files";
import { formatBytes, formatNumber, greetingKey } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { thumbUrl, useDocuments, emptyFilter } from "@/lib/paperless";
import { thumb, useBucket, useBuckets } from "@/lib/photos";
import { ServiceIcon, serviceColor } from "@/components/ServiceIcon";
import { Button, Card, Section, Spinner, cn } from "@/components/ui";
import { FileTile } from "@/components/files/FileThumb";
import { useUploads } from "@/components/files/Uploads";
import { useFileController } from "@/components/files/useFileController";
import { usePaperlessUpload } from "@/components/documents/PaperlessUploads";

const order: ServiceName[] = ["nextcloud", "paperless", "immich"];
const routes: Record<ServiceName, string> = { nextcloud: "/files", paperless: "/documents", immich: "/photos" };

/** Stable colour per folder name for the "areas" tiles. */
const areaColors = ["#7c6cff", "#16a34a", "#3b82f6", "#e5484d", "#f59e0b", "#d946ef", "#0ea5e9", "#f97316", "#14b8a6", "#64748b"];
function areaColor(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return areaColors[h % areaColors.length];
}

export function TodayPage() {
  const { t, locale } = useT();
  const { user } = useMe();
  const navigate = useNavigate();
  const connections = useConnections();
  const conn = (s: ServiceName) => connections.data?.find((c) => c.service === s);
  const nc = !!conn("nextcloud")?.connected;
  const pl = !!conn("paperless")?.connected;
  const im = !!conn("immich")?.connected;
  const anyEnabled = connections.data?.some((c) => c.enabled);
  const dashboard = useDashboard();

  const date = new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
  const firstName = user.displayName.split(" ")[0];

  return (
    <div className="space-y-10">
      <header className="animate-fade-up">
        <p className="text-[12.5px] font-bold tracking-[0.14em] text-subtle uppercase">{date}</p>
        <h1 className="mt-2 font-display text-[38px] leading-[1.02] font-extrabold tracking-tight md:text-[46px]">
          {t(greetingKey())}
          <br />
          <span className="text-gradient">{firstName}</span>.
        </h1>
        <button
          onClick={() => navigate("/search")}
          className="mt-6 flex h-13 w-full max-w-2xl items-center gap-3 rounded-2xl border border-line bg-surface px-4 text-left text-subtle shadow-card transition hover:border-line-strong"
        >
          <Search className="size-5" />
          <span className="min-w-0 flex-1 truncate text-[15.5px]">{t("today.search")}</span>
          <kbd className="hidden rounded-md border border-line px-1.5 py-0.5 text-[11px] font-semibold md:inline">⌘K</kbd>
        </button>
      </header>

      {connections.isLoading ? (
        <Spinner />
      ) : !anyEnabled ? (
        <SetupCard admin={user.role === "admin"} />
      ) : (
        <>
          {(nc || pl) && <QuickActions nc={nc} pl={pl} />}
          {nc && <Recent />}
          {(nc || pl) && <Areas nc={nc} pl={pl} />}
          {pl && <InboxSection />}
          {im && <PhotoStrip />}
          <Section
            title={t("today.services")}
            action={
              <Link to="/settings/connections" className="flex items-center gap-0.5 text-[14px] font-semibold text-accent">
                {t("settings.connections")}
                <ChevronRight className="size-4" />
              </Link>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {order.map((s) => {
                const c = conn(s);
                if (!c?.enabled) return null;
                return <ServiceTile key={s} conn={c} dashboard={dashboard.data} loading={dashboard.isLoading} />;
              })}
            </div>
          </Section>
        </>
      )}
    </div>
  );
}

// ---- Quick actions ---------------------------------------------------------------------

function QuickActions({ nc, pl }: { nc: boolean; pl: boolean }) {
  const { t } = useT();
  const { upload } = useUploads();
  const { send } = usePaperlessUpload();
  const { services } = useMe();
  const ctl = useFileController();
  const fileInput = useRef<HTMLInputElement>(null);
  const scanInput = useRef<HTMLInputElement>(null);

  const actions: { key: string; label: string; icon: ReactNode; color: string; onClick: () => void }[] = [];
  if (nc) actions.push({ key: "upload", label: t("today.actionUpload"), icon: <Upload />, color: serviceColor.nextcloud, onClick: () => fileInput.current?.click() });
  if (pl) actions.push({ key: "scan", label: t("today.actionScan"), icon: <ScanLine />, color: serviceColor.paperless, onClick: () => scanInput.current?.click() });
  if (nc && services.office.enabled)
    actions.push({ key: "doc", label: t("today.actionDocument"), icon: <FilePlus2 />, color: serviceColor.office, onClick: () => ctl.newDocument("/", "docx") });
  if (nc) actions.push({ key: "folder", label: t("files.newFolder"), icon: <FolderClosed />, color: "#64748b", onClick: () => ctl.newFolder("/") });

  return (
    <div>
      <input ref={fileInput} type="file" multiple hidden onChange={(e) => (upload(Array.from(e.target.files ?? []), "/"), (e.target.value = ""))} />
      <input
        ref={scanInput}
        type="file"
        accept="image/*,application/pdf"
        capture="environment"
        hidden
        onChange={(e) => (send(Array.from(e.target.files ?? [])), (e.target.value = ""))}
      />
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 sm:mx-0 sm:grid sm:grid-cols-4 sm:px-0">
        {actions.map((a) => (
          <button
            key={a.key}
            onClick={a.onClick}
            className="flex min-w-[118px] shrink-0 flex-col items-start gap-3 rounded-3xl border border-line bg-surface p-4 text-left shadow-card transition hover:-translate-y-0.5 hover:border-line-strong active:scale-[0.98]"
          >
            <span className="flex size-10 items-center justify-center rounded-2xl text-white [&>svg]:size-5" style={{ background: a.color }}>
              {a.icon}
            </span>
            <span className="text-[14px] font-semibold">{a.label}</span>
          </button>
        ))}
      </div>
      {ctl.elements}
    </div>
  );
}

// ---- Recent files ----------------------------------------------------------------------

function Recent() {
  const { t } = useT();
  const recent = useRecent();
  const ctl = useFileController();
  const items = (recent.data ?? []).slice(0, 12);
  if (recent.isError || (!recent.isLoading && items.length === 0)) return null;
  return (
    <Section
      title={t("today.continue")}
      action={
        <Link to="/files?view=recent" className="flex items-center gap-0.5 text-[14px] font-semibold text-accent">
          {t("today.all")}
          <ChevronRight className="size-4" />
        </Link>
      }
    >
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {recent.isLoading
          ? Array.from({ length: 5 }).map((_, i) => <div key={i} className="aspect-[4/3] w-44 shrink-0 animate-pulse rounded-2xl bg-surface-2" />)
          : items.map((e) => <RecentCard key={e.path} entry={e} onOpen={() => ctl.open(e, items)} />)}
      </div>
      {ctl.elements}
    </Section>
  );
}

function RecentCard({ entry, onOpen }: { entry: FileEntry; onOpen: () => void }) {
  const { t } = useT();
  const parent = entry.path.split("/").slice(1, -1).join(" / ") || t("files.root");
  return (
    <button onClick={onOpen} className="group w-44 shrink-0 text-left sm:w-48">
      <FileTile entry={entry} className="shadow-card transition group-hover:-translate-y-0.5" />
      <div className="mt-2 truncate text-[13.5px] font-semibold">{entry.name}</div>
      <div className="truncate text-[12px] text-subtle">{parent}</div>
    </button>
  );
}

// ---- Areas ------------------------------------------------------------------------------
// Configured areas bundle folder, tag and album. Until there are any, the top-level folders
// are shown as before, with an offer to set areas up from the Paperless tags.

function Areas({ nc, pl }: { nc: boolean; pl: boolean }) {
  const { t } = useT();
  const areas = useAreas();
  const subtitle = useAreaSubtitle();
  const [suggest, setSuggest] = useState(false);
  const list = areas.data ?? [];
  if (areas.isLoading) return null;
  if (list.length === 0) {
    return (
      <>
        <Card className="relative overflow-hidden p-5">
          <div className="pointer-events-none absolute -top-12 -right-12 size-40 rounded-full bg-accent opacity-15 blur-3xl" />
          <h2 className="font-display text-[18px] font-bold">{t("areas.setupTitle")}</h2>
          <p className="mt-1 max-w-xl text-[14px] text-muted">{pl ? t("areas.setupText") : t("areas.setupTextNoTags")}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" icon={<Sparkles className="size-4" />} onClick={() => setSuggest(true)}>
              {t("areas.suggest")}
            </Button>
            <Link to="/areas" className="inline-flex h-10 items-center rounded-xl border border-line bg-surface-2 px-4 text-sm font-semibold transition hover:border-line-strong">
              {t("areas.manage")}
            </Link>
          </div>
        </Card>
        {nc && <FolderTiles />}
        {suggest && <AreaSuggestions onClose={() => setSuggest(false)} />}
      </>
    );
  }
  return (
    <Section
      title={t("today.areas")}
      action={
        <Link to="/areas" className="flex items-center gap-1 text-[14px] font-semibold text-accent">
          <Settings2 className="size-4" />
          {t("areas.manage")}
        </Link>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {list.map((a) => (
          <AreaTile key={a.id} area={a} subtitle={subtitle(a)} />
        ))}
      </div>
    </Section>
  );
}

function FolderTiles() {
  const { t, locale } = useT();
  const root = useFolder("/");
  const dirs = (root.data?.items ?? []).filter((i) => i.type === "dir").sort((a, b) => a.name.localeCompare(b.name, locale));
  if (!dirs.length) return null;
  return (
    <Section title={t("today.folders")}>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
        {dirs.slice(0, 12).map((d) => {
          const color = areaColor(d.name);
          return (
            <Link
              key={d.path}
              to={folderRoute(d.path)}
              className="group relative overflow-hidden rounded-2xl border border-line bg-surface p-4 shadow-card transition hover:-translate-y-0.5 hover:border-line-strong"
            >
              <div className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-20 blur-2xl" style={{ background: color }} />
              <span className="mb-3 block size-2.5 rounded-full" style={{ background: color }} />
              <div className="truncate text-[14.5px] font-semibold">{d.name}</div>
              <div className="text-[12px] text-subtle">{formatBytes(d.size, locale)}</div>
            </Link>
          );
        })}
      </div>
    </Section>
  );
}

// ---- Paperless inbox ------------------------------------------------------------------------

function InboxSection() {
  const { t, locale } = useT();
  const docs = useDocuments({ ...emptyFilter, inbox: true });
  const items = docs.data?.pages[0]?.results.slice(0, 8) ?? [];
  const count = docs.data?.pages[0]?.count ?? 0;
  if (docs.isError || (!docs.isLoading && items.length === 0)) return null;
  return (
    <Section
      title={t("today.inboxTitle")}
      description={count ? t("today.inboxCount", { n: count }) : undefined}
      action={
        <Link to="/inbox" className="flex items-center gap-0.5 text-[14px] font-semibold text-accent">
          {t("today.all")}
          <ChevronRight className="size-4" />
        </Link>
      }
    >
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {items.map((d) => (
          <Link key={d.id} to={`/documents/${d.id}`} className="group w-32 shrink-0 sm:w-36">
            <div className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-line bg-surface-2 shadow-card transition group-hover:-translate-y-0.5">
              <img src={thumbUrl(d.id)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover object-top" />
              <span className="absolute top-2 left-2 rounded-full bg-[var(--svc-paperless)] p-1 text-white">
                <Inbox className="size-3" />
              </span>
            </div>
            <div className="mt-2 line-clamp-2 text-[13px] leading-snug font-semibold">{d.title}</div>
            <div className="text-[11.5px] text-subtle">{d.created && new Date(d.created).toLocaleDateString(locale, { day: "numeric", month: "short" })}</div>
          </Link>
        ))}
      </div>
    </Section>
  );
}

// ---- Photo strip --------------------------------------------------------------------------

function PhotoStrip() {
  const { t, locale } = useT();
  const buckets = useBuckets();
  const latest = buckets.data?.[0]?.bucket;
  const assets = useBucket(latest ?? "", !!latest);
  const items = (assets.data ?? []).filter((a) => a.type === "IMAGE").slice(0, 12);
  if (!latest || (!assets.isLoading && items.length === 0)) return null;
  const label = new Date(latest).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <Section
      title={t("today.photos")}
      description={label}
      action={
        <Link to="/photos" className="flex items-center gap-0.5 text-[14px] font-semibold text-accent">
          {t("today.all")}
          <ChevronRight className="size-4" />
        </Link>
      }
    >
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {assets.isLoading
          ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="size-28 shrink-0 animate-pulse rounded-2xl bg-surface-2 sm:size-36" />)
          : items.map((a, i) => (
              <Link
                key={a.id}
                to="/photos"
                className={cn("shrink-0 overflow-hidden rounded-2xl bg-surface-2 shadow-card", i === 0 ? "h-28 w-44 sm:h-36 sm:w-56" : "size-28 sm:size-36")}
              >
                <img src={thumb(a.id, i === 0 ? "preview" : "thumbnail")} alt="" loading="lazy" className="size-full object-cover transition duration-300 hover:scale-[1.04]" />
              </Link>
            ))}
      </div>
    </Section>
  );
}

// ---- Setup & service tiles --------------------------------------------------------------------

function SetupCard({ admin }: { admin: boolean }) {
  const { t } = useT();
  return (
    <Card className="relative overflow-hidden p-6 md:p-8">
      <div className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-accent-gradient opacity-20 blur-3xl" />
      <div className="relative max-w-lg">
        <div className="mb-4 flex gap-2">
          <ServiceIcon service="nextcloud" size="sm" />
          <ServiceIcon service="office" size="sm" />
          <ServiceIcon service="paperless" size="sm" />
          <ServiceIcon service="immich" size="sm" />
        </div>
        <h2 className="font-display text-2xl font-extrabold tracking-tight">{t("today.setupTitle")}</h2>
        <p className="mt-1.5 text-[15px] text-muted">{admin ? t("today.setupAdmin") : t("today.setupUser")}</p>
        {admin && (
          <Link to="/settings/services" className="mt-5 inline-block">
            <Button variant="primary" icon={<Settings2 className="size-4" />}>
              {t("today.setupAdminCta")}
            </Button>
          </Link>
        )}
      </div>
    </Card>
  );
}

function ServiceTile({ conn, dashboard, loading }: { conn: Connection; dashboard?: Dashboard; loading: boolean }) {
  const { t, locale } = useT();
  const s = conn.service;
  const color = serviceColor[s];

  let body: ReactNode;
  if (!conn.connected) {
    body = (
      <div className="flex items-center justify-between gap-3">
        <span className="text-[14px] text-muted">{t("today.notConnected")}</span>
        <span className="flex items-center gap-1 text-[14px] font-semibold text-accent">
          {t("today.connectCta")} <ArrowRight className="size-4" />
        </span>
      </div>
    );
  } else if (loading || !dashboard) {
    body = <div className="h-12 animate-pulse rounded-xl bg-surface-2" />;
  } else {
    const r = dashboard[s];
    if (!r.ok) {
      body = <span className="text-[14px] font-medium text-danger">{t("today.error")}</span>;
    } else if (s === "nextcloud") {
      const d = (r as Extract<Dashboard["nextcloud"], { ok: true }>).data;
      const pct = d.total ? Math.min(100, (d.used / d.total) * 100) : null;
      body = (
        <div>
          <div className="flex items-baseline gap-1.5">
            <span className="font-display text-[28px] font-extrabold tracking-tight">{formatBytes(d.used, locale)}</span>
            {d.total ? <span className="text-[14px] text-muted">{t("today.storageOf", { total: formatBytes(d.total, locale) })}</span> : null}
          </div>
          {pct !== null && (
            <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full rounded-full" style={{ width: `${Math.max(pct, 2)}%`, background: color }} />
            </div>
          )}
        </div>
      );
    } else if (s === "paperless") {
      const d = (r as Extract<Dashboard["paperless"], { ok: true }>).data;
      body = (
        <div className="flex items-end gap-6">
          <Stat value={formatNumber(d.documents, locale)} label={t("today.documents")} />
          <Stat value={formatNumber(d.inbox, locale)} label={t("today.inbox")} tone={d.inbox > 0 ? color : undefined} />
        </div>
      );
    } else {
      const d = (r as Extract<Dashboard["immich"], { ok: true }>).data;
      body = (
        <div className="flex items-end gap-6">
          <Stat value={formatNumber(d.images, locale)} label={t("today.photos")} />
          <Stat value={formatNumber(d.videos, locale)} label={t("today.videos")} />
        </div>
      );
    }
  }

  return (
    <Link
      to={conn.connected ? routes[s] : "/settings/connections"}
      className="group relative block overflow-hidden rounded-3xl border border-line bg-surface p-5 shadow-card transition hover:-translate-y-0.5 hover:border-line-strong"
    >
      <div className="pointer-events-none absolute -top-16 -right-16 size-40 rounded-full opacity-[0.16] blur-2xl transition group-hover:opacity-25" style={{ background: color }} />
      <div className="relative mb-5 flex items-center gap-3">
        <ServiceIcon service={s} />
        <div className="min-w-0">
          <div className="font-display text-[16.5px] font-bold">{t(`service.${s}`)}</div>
          <div className="truncate text-[12.5px] text-subtle">{conn.account ?? t(`service.${s}.desc`)}</div>
        </div>
        <ChevronRight className="ml-auto size-5 text-subtle transition group-hover:translate-x-0.5" />
      </div>
      <div className="relative">{body}</div>
    </Link>
  );
}

function Stat({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <div>
      <div className="font-display text-[28px] leading-none font-extrabold tracking-tight" style={tone ? { color: tone } : undefined}>
        {value}
      </div>
      <div className="mt-1 text-[13px] text-muted">{label}</div>
    </div>
  );
}
