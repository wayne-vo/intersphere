import { Link } from "react-router";
import { ExternalLink, Sparkles } from "lucide-react";
import { useConnections, type ServiceName } from "@/lib/api";
import { useT, type MessageKey } from "@/lib/i18n";
import { ServiceIcon, serviceColor } from "@/components/ServiceIcon";
import { Button, Card, PageHeader } from "@/components/ui";

const meta: Record<ServiceName, { title: MessageKey; text: MessageKey }> = {
  nextcloud: { title: "nav.files", text: "soon.files" },
  paperless: { title: "nav.documents", text: "soon.documents" },
  immich: { title: "nav.photos", text: "soon.photos" },
};

export function ComingSoonPage({ service }: { service: ServiceName }) {
  const { t } = useT();
  const { data } = useConnections();
  const conn = data?.find((c) => c.service === service);
  const name = t(`service.${service}`);

  return (
    <div>
      <PageHeader title={t(meta[service].title)} subtitle={t(`service.${service}.desc`)} accent={serviceColor[service]} />
      <Card className="relative overflow-hidden p-6 md:p-10">
        <div
          className="pointer-events-none absolute -top-28 -right-20 size-80 rounded-full opacity-20 blur-3xl"
          style={{ background: serviceColor[service] }}
        />
        <div className="relative max-w-xl">
          <ServiceIcon service={service} size="lg" />
          <div className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-1 text-[12px] font-bold text-accent">
            <Sparkles className="size-3.5" /> {t("soon.title")}
          </div>
          <p className="mt-3 text-[16px] leading-relaxed text-muted">{t(meta[service].text)}</p>
          <div className="mt-6 flex flex-wrap gap-2">
            {conn?.url && (
              <a href={conn.url} target="_blank" rel="noreferrer">
                <Button variant="secondary" icon={<ExternalLink className="size-4" />}>
                  {t("soon.openIn", { service: name })}
                </Button>
              </a>
            )}
            {conn?.enabled && !conn.connected && (
              <Link to="/settings/connections">
                <Button variant="primary">{t("common.connect")}</Button>
              </Link>
            )}
          </div>
          {conn?.enabled && !conn.connected && <p className="mt-3 text-[13px] text-subtle">{t("soon.connectFirst", { service: name })}</p>}
        </div>
      </Card>
    </div>
  );
}
