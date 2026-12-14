import { Link } from "react-router";
import { ArrowRight, ChevronRight, Search, Settings2 } from "lucide-react";
import { useConnections, useDashboard, useMe, type Connection, type Dashboard, type ServiceName } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { formatBytes, formatNumber, greetingKey } from "@/lib/format";
import { ServiceIcon, serviceColor } from "@/components/ServiceIcon";
import { Button, Card, Section, Spinner, cn } from "@/components/ui";

const order: ServiceName[] = ["nextcloud", "paperless", "immich"];
const routes: Record<ServiceName, string> = { nextcloud: "/files", paperless: "/documents", immich: "/photos" };

export function TodayPage() {
  const { t, locale } = useT();
  const { user } = useMe();
  const connections = useConnections();
  const anyEnabled = connections.data?.some((c) => c.enabled);
  const anyConnected = connections.data?.some((c) => c.connected);
  const dashboard = useDashboard();

  const date = new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
  const firstName = user.displayName.split(" ")[0];

  return (
    <div className="space-y-9">
      <header className="animate-fade-up">
        <p className="text-[12.5px] font-bold tracking-[0.14em] text-subtle uppercase">{date}</p>
        <h1 className="mt-2 font-display text-[38px] leading-[1.02] font-extrabold tracking-tight md:text-[46px]">
          {t(greetingKey())}
          <br />
          <span className="text-gradient">{firstName}</span>.
        </h1>
        <div
          className="mt-6 flex h-13 max-w-2xl items-center gap-3 rounded-2xl border border-line bg-surface px-4 text-subtle shadow-card"
          title={t("today.searchSoon")}
        >
          <Search className="size-5" />
          <span className="text-[15.5px]">{t("today.search")}</span>
        </div>
      </header>

      {connections.isLoading ? (
        <Spinner />
      ) : !anyEnabled ? (
        <SetupCard admin={user.role === "admin"} />
      ) : (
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
              const conn = connections.data?.find((c) => c.service === s);
              if (!conn?.enabled) return null;
              return <ServiceTile key={s} conn={conn} dashboard={anyConnected ? dashboard.data : undefined} loading={dashboard.isLoading} />;
            })}
          </div>
        </Section>
      )}
    </div>
  );
}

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

  let body: React.ReactNode;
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
      className={cn(
        "group relative block overflow-hidden rounded-3xl border border-line bg-surface p-5 shadow-card transition hover:-translate-y-0.5 hover:border-line-strong",
      )}
    >
      <div
        className="pointer-events-none absolute -top-16 -right-16 size-40 rounded-full opacity-[0.16] blur-2xl transition group-hover:opacity-25"
        style={{ background: color }}
      />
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
