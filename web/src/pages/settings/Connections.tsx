import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, Link2Off, LogIn, RefreshCw } from "lucide-react";
import { api, useConnections, type Connection, type ServiceName } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { ServiceIcon } from "@/components/ServiceIcon";
import { Badge, Button, Card, Field, Input, Notice, PageHeader, Segmented, Spinner } from "@/components/ui";

export function ConnectionsPage() {
  const { t } = useT();
  const { data, isLoading } = useConnections();
  return (
    <div>
      <PageHeader title={t("settings.connections")} subtitle={t("connections.intro")} />
      {isLoading ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {data?.map((c) => <ConnectionCard key={c.service} conn={c} />)}
        </div>
      )}
    </div>
  );
}

function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ["connections"] }), qc.invalidateQueries({ queryKey: ["dashboard"] })]);
}

function ConnectionCard({ conn }: { conn: Connection }) {
  const { t } = useT();
  const refresh = useRefresh();
  const [verify, setVerify] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [busy, setBusy] = useState<"verify" | "disconnect" | null>(null);
  const name = t(`service.${conn.service}`);

  async function doVerify() {
    setBusy("verify");
    setVerify(null);
    try {
      await api(`/connections/${conn.service}/verify`, { method: "POST" });
      setVerify({ tone: "success", text: t("connections.verified") });
    } catch (err) {
      setVerify({ tone: "danger", text: errorMessage(t, err) });
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    if (!confirm(t("connections.disconnectConfirm", { service: name }))) return;
    setBusy("disconnect");
    try {
      await api(`/connections/${conn.service}`, { method: "DELETE" });
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="p-5">
      <div className="flex items-center gap-3">
        <ServiceIcon service={conn.service} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-display text-[16.5px] font-bold">{name}</span>
            {conn.connected && (
              <Badge tone="success">
                <CheckCircle2 className="size-3" />
                {t("common.enabled")}
              </Badge>
            )}
          </div>
          <div className="truncate text-[13px] text-subtle">
            {conn.connected ? t("connections.connectedAs", { account: conn.account ?? "" }) : conn.enabled ? conn.url : t("connections.notEnabled")}
          </div>
        </div>
      </div>

      {conn.enabled && (
        <div className="mt-4">
          {conn.connected ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button size="sm" icon={<RefreshCw className="size-3.5" />} loading={busy === "verify"} onClick={doVerify}>
                  {t("common.check")}
                </Button>
                <Button size="sm" variant="danger" icon={<Link2Off className="size-3.5" />} loading={busy === "disconnect"} onClick={disconnect}>
                  {t("common.disconnect")}
                </Button>
              </div>
              {verify && <Notice tone={verify.tone}>{verify.text}</Notice>}
            </div>
          ) : conn.service === "nextcloud" ? (
            <NextcloudConnect onDone={refresh} />
          ) : (
            <CredentialConnect service={conn.service} onDone={refresh} />
          )}
        </div>
      )}
    </Card>
  );
}

function NextcloudConnect({ onDone }: { onDone: () => Promise<unknown> }) {
  const { t } = useT();
  const [flow, setFlow] = useState<{ id: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [manual, setManual] = useState(false);
  const [form, setForm] = useState({ loginName: "", password: "" });
  const [saving, setSaving] = useState(false);
  const popup = useRef<Window | null>(null);
  const latest = useRef({ onDone, t });
  latest.current = { onDone, t };

  useEffect(() => {
    const { onDone, t } = latest.current;
    if (!flow) return;
    let stop = false;
    const tick = async () => {
      try {
        const r = await api<{ status: "pending" | "connected" | "expired" }>(`/connections/nextcloud/flow/${flow.id}/poll`, { method: "POST" });
        if (stop) return;
        if (r.status === "connected") {
          popup.current?.close();
          setFlow(null);
          await onDone();
          return;
        }
        if (r.status === "expired") {
          setFlow(null);
          setError(t("connections.ncExpired"));
          return;
        }
      } catch (err) {
        if (stop) return;
        setError(errorMessage(t, err));
      }
      if (!stop) timer = window.setTimeout(tick, 2000);
    };
    let timer = window.setTimeout(tick, 2000);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [flow]);

  async function start() {
    setError(null);
    setStarting(true);
    // Open the window synchronously so Safari does not treat it as a popup.
    popup.current = window.open("about:blank", "_blank");
    try {
      const r = await api<{ flowId: string; loginUrl: string }>("/connections/nextcloud/flow", { method: "POST" });
      if (popup.current) popup.current.location.href = r.loginUrl;
      setFlow({ id: r.flowId, url: r.loginUrl });
    } catch (err) {
      popup.current?.close();
      setError(errorMessage(t, err));
    } finally {
      setStarting(false);
    }
  }

  async function submitManual(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api("/connections/nextcloud/password", { body: form });
      await onDone();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      {flow ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-accent-soft px-4 py-3">
          <Spinner className="size-4 text-accent" />
          <span className="flex-1 text-[14px] font-medium">{t("connections.ncWaiting")}</span>
          <a href={flow.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[13.5px] font-semibold text-accent">
            {t("common.open")} <ExternalLink className="size-3.5" />
          </a>
          <button onClick={() => setFlow(null)} className="text-[13.5px] font-semibold text-muted">
            {t("common.cancel")}
          </button>
        </div>
      ) : (
        <>
          <Button variant="primary" icon={<LogIn className="size-4" />} loading={starting} onClick={start}>
            {t("connections.ncFlow")}
          </Button>
          <p className="text-[12.5px] text-subtle">{t("connections.ncFlowHint")}</p>
        </>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {!flow &&
        (manual ? (
          <form onSubmit={submitManual} className="space-y-3 border-t border-line pt-4">
            <Field label={t("connections.ncLoginName")}>
              {(id) => (
                <Input id={id} autoCapitalize="none" autoCorrect="off" value={form.loginName} onChange={(e) => setForm({ ...form, loginName: e.target.value })} required />
              )}
            </Field>
            <Field label={t("connections.ncAppPassword")}>
              {(id) => <Input id={id} type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />}
            </Field>
            <Button type="submit" loading={saving}>
              {t("common.connect")}
            </Button>
          </form>
        ) : (
          <button onClick={() => setManual(true)} className="text-[13px] font-semibold text-accent">
            {t("connections.ncManual")}
          </button>
        ))}
    </div>
  );
}

function CredentialConnect({ service, onDone }: { service: Exclude<ServiceName, "nextcloud">; onDone: () => Promise<unknown> }) {
  const { t } = useT();
  const [mode, setMode] = useState<"password" | "token">("password");
  const [form, setForm] = useState({ user: "", password: "", token: "" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isImmich = service === "immich";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body =
      mode === "token"
        ? isImmich
          ? { apiKey: form.token }
          : { token: form.token }
        : isImmich
          ? { email: form.user, password: form.password }
          : { username: form.user, password: form.password };
    try {
      await api(`/connections/${service}`, { body });
      await onDone();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          { value: "password", label: isImmich ? t("connections.withEmail") : t("connections.withPassword") },
          { value: "token", label: isImmich ? t("connections.withApiKey") : t("connections.withToken") },
        ]}
      />
      {mode === "password" ? (
        <>
          <Field label={isImmich ? t("field.email") : t("field.username")}>
            {(id) => (
              <Input
                id={id}
                type={isImmich ? "email" : "text"}
                autoCapitalize="none"
                autoCorrect="off"
                value={form.user}
                onChange={(e) => setForm({ ...form, user: e.target.value })}
                required
              />
            )}
          </Field>
          <Field label={t("field.password")} hint={isImmich ? t("connections.immichHint") : t("connections.paperlessHint")}>
            {(id) => <Input id={id} type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />}
          </Field>
        </>
      ) : (
        <Field label={isImmich ? t("connections.immichKey") : t("connections.paperlessToken")}>
          {(id) => (
            <Input id={id} type="password" autoComplete="off" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} required />
          )}
        </Field>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      <Button type="submit" variant="primary" loading={saving}>
        {t("common.connect")}
      </Button>
    </form>
  );
}
