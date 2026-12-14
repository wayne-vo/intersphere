import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, Cloud, Copy, MoreHorizontal, Plus, Shield, XCircle } from "lucide-react";
import { api, useMe, type OfficeConfig, type ServiceConfig, type Services, type User } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { ServiceIcon, type ServiceKey } from "@/components/ServiceIcon";
import { Avatar } from "@/components/Shell";
import { Badge, Button, Card, Field, Input, Modal, Notice, PageHeader, Segmented, Spinner, Toggle } from "@/components/ui";

// ---- Services ------------------------------------------------------------------

type Form = {
  nextcloud: Required<ServiceConfig>;
  paperless: Required<ServiceConfig>;
  immich: Required<ServiceConfig>;
  office: Required<ServiceConfig> & { jwtHeader: string; jwtSecret: string; hasSecret: boolean; nexdeskUrl: string };
  onedrive: { enabled: boolean; clientId: string; clientSecret: string; tenant: string; hasSecret: boolean };
};

function toForm(s: Services): Form {
  const base = (c: ServiceConfig) => ({ enabled: c.enabled, url: c.url, internalUrl: c.internalUrl ?? "", insecureTls: c.insecureTls ?? false });
  const o = s.office as OfficeConfig;
  return {
    nextcloud: base(s.nextcloud),
    paperless: base(s.paperless),
    immich: base(s.immich),
    office: { ...base(o), jwtHeader: o.jwtHeader ?? "Authorization", jwtSecret: "", hasSecret: o.hasSecret ?? false, nexdeskUrl: o.nexdeskUrl ?? "" },
    onedrive: {
      enabled: s.onedrive?.enabled ?? false,
      clientId: s.onedrive?.clientId ?? "",
      clientSecret: "",
      tenant: s.onedrive?.tenant ?? "common",
      hasSecret: s.onedrive?.hasSecret ?? false,
    },
  };
}

export function ServicesPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["admin", "services"], queryFn: () => api<Services>("/admin/services") });
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (query.data && !form) setForm(toForm(query.data));
  }, [query.data, form]);

  const save = useMutation({
    mutationFn: (f: Form) => {
      const { hasSecret: _h, jwtSecret, ...office } = f.office;
      const { hasSecret: _o, clientSecret, ...onedrive } = f.onedrive;
      return api<Services>("/admin/services", {
        method: "PUT",
        body: { ...f, office: { ...office, jwtSecret: jwtSecret || undefined }, onedrive: { ...onedrive, clientSecret: clientSecret || undefined } },
      });
    },
    onSuccess: async (data) => {
      setForm(toForm(data));
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
      await Promise.all([qc.invalidateQueries({ queryKey: ["status"] }), qc.invalidateQueries({ queryKey: ["connections"] })]);
    },
  });

  if (!form) return <Spinner />;
  const set = <K extends keyof Form>(k: K, patch: Partial<Form[K]>) => setForm({ ...form, [k]: { ...form[k], ...patch } });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(form);
      }}
      className="space-y-4"
    >
      <PageHeader title={t("settings.services")} subtitle={t("services.intro")} />
      {(["nextcloud", "paperless", "immich"] as const).map((s) => (
        <ServiceBlock key={s} service={s} value={form[s]} onChange={(p) => set(s, p)} />
      ))}
      <ServiceBlock
        service="office"
        value={form.office}
        onChange={(p) => set("office", p)}
        urlLabel={t("services.officeUrl")}
        urlHint={t("services.officeUrlHint")}
        extra={
          <>
            <Field label={t("services.jwtSecret")} hint={t("services.jwtSecretHint")}>
              {(id) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="off"
                  placeholder={form.office.hasSecret ? t("services.jwtSecretStored") : ""}
                  value={form.office.jwtSecret}
                  onChange={(e) => set("office", { jwtSecret: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("services.jwtHeader")}>
              {(id) => <Input id={id} value={form.office.jwtHeader} onChange={(e) => set("office", { jwtHeader: e.target.value })} />}
            </Field>
            <Field label={t("services.nexdeskUrl")} optional={t("common.optional")} hint={t("services.nexdeskUrlHint")}>
              {(id) => (
                <Input id={id} type="url" inputMode="url" placeholder="https://" value={form.office.nexdeskUrl} onChange={(e) => set("office", { nexdeskUrl: e.target.value })} />
              )}
            </Field>
          </>
        }
      />
      <OnedriveBlock value={form.onedrive} onChange={(p) => set("onedrive", p)} />
      <div className="sticky bottom-24 z-10 flex items-center gap-3 rounded-2xl border border-line glass p-3 shadow-float md:bottom-6">
        <Button type="submit" variant="primary" loading={save.isPending}>
          {t("common.save")}
        </Button>
        {saved && <span className="text-[13.5px] font-medium text-success">{t("common.saved")}</span>}
        {save.error && <span className="text-[13.5px] text-danger">{errorMessage(t, save.error)}</span>}
      </div>
    </form>
  );
}

function ServiceBlock({
  service,
  value,
  onChange,
  urlLabel,
  urlHint,
  extra,
}: {
  service: ServiceKey;
  value: Required<ServiceConfig>;
  onChange: (p: Partial<Required<ServiceConfig>>) => void;
  urlLabel?: string;
  urlHint?: string;
  extra?: ReactNode;
}) {
  const { t } = useT();
  const [test, setTest] = useState<{ ok: boolean; ms: number; detail?: string } | null>(null);
  const [testing, setTesting] = useState(false);

  async function runTest() {
    setTesting(true);
    setTest(null);
    try {
      setTest(await api("/admin/services/test", { body: { service, url: value.url, internalUrl: value.internalUrl, insecureTls: value.insecureTls } }));
    } catch (err) {
      setTest({ ok: false, ms: 0, detail: errorMessage(t, err) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <Card className="p-5">
      <div className="flex items-center gap-3">
        <ServiceIcon service={service} />
        <div className="min-w-0 flex-1">
          <div className="font-display text-[16.5px] font-bold">{t(`service.${service}`)}</div>
          <div className="truncate text-[13px] text-subtle">{t(`service.${service}.desc`)}</div>
        </div>
        <Toggle checked={value.enabled} onChange={(enabled) => onChange({ enabled })} label={t(`service.${service}`)} />
      </div>
      {value.enabled && (
        <div className="mt-5 space-y-4">
          <Field label={urlLabel ?? t("services.url")} hint={urlHint ?? t("services.urlHint")}>
            {(id) => (
              <Input id={id} type="url" inputMode="url" placeholder="https://" value={value.url} onChange={(e) => onChange({ url: e.target.value })} required />
            )}
          </Field>
          <Field label={t("services.internalUrl")} optional={t("common.optional")} hint={t("services.internalUrlHint")}>
            {(id) => (
              <Input id={id} type="url" inputMode="url" placeholder="http://" value={value.internalUrl} onChange={(e) => onChange({ internalUrl: e.target.value })} />
            )}
          </Field>
          <label className="flex items-center justify-between gap-3 text-[14px]">
            <span className="text-muted">{t("services.insecureTls")}</span>
            <Toggle checked={value.insecureTls} onChange={(insecureTls) => onChange({ insecureTls })} />
          </label>
          {extra}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" loading={testing} onClick={runTest} disabled={!value.url}>
              {t("common.test")}
            </Button>
            {test &&
              (test.ok ? (
                <span className="flex items-center gap-1.5 text-[13.5px] font-medium text-success">
                  <CheckCircle2 className="size-4" />
                  {t("services.testOk", { ms: test.ms })}
                  {test.detail ? ` · ${test.detail}` : ""}
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-[13.5px] font-medium text-danger">
                  <XCircle className="size-4" />
                  {t("services.testFail")}
                  {test.detail ? ` · ${test.detail}` : ""}
                </span>
              ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/** Microsoft app registration for OneDrive drives (no URL: Microsoft Graph is always the same). */
function OnedriveBlock({ value, onChange }: { value: Form["onedrive"]; onChange: (p: Partial<Form["onedrive"]>) => void }) {
  const { t } = useT();
  const redirect = `${window.location.origin}/api/onedrive/callback`;
  const [copied, setCopied] = useState(false);
  return (
    <Card className="p-5">
      <div className="flex items-center gap-3">
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#0a64d6] text-white">
          <Cloud className="size-5" strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-display text-[16.5px] font-bold">{t("service.onedrive")}</div>
          <div className="truncate text-[13px] text-subtle">{t("service.onedrive.desc")}</div>
        </div>
        <Toggle checked={value.enabled} onChange={(enabled) => onChange({ enabled })} label={t("service.onedrive")} />
      </div>
      {value.enabled && (
        <div className="mt-5 space-y-4">
          <p className="rounded-2xl bg-surface-2 p-3.5 text-[13px] leading-relaxed text-muted">{t("services.onedriveHowto")}</p>
          <Field label={t("services.redirectUri")}>
            {(id) => (
              <div className="flex gap-2">
                <Input id={id} readOnly value={redirect} className="font-mono text-[12.5px]" onFocus={(e) => e.target.select()} />
                <Button
                  type="button"
                  size="sm"
                  icon={copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  onClick={() => void navigator.clipboard?.writeText(redirect).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)))}
                >
                  {copied ? t("common.copied") : t("common.copy")}
                </Button>
              </div>
            )}
          </Field>
          <Field label={t("services.clientId")}>
            {(id) => (
              <Input id={id} value={value.clientId} autoComplete="off" spellCheck={false} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => onChange({ clientId: e.target.value })} required />
            )}
          </Field>
          <Field label={t("services.clientSecret")}>
            {(id) => (
              <Input
                id={id}
                type="password"
                autoComplete="off"
                placeholder={value.hasSecret ? t("services.clientSecretStored") : ""}
                value={value.clientSecret}
                onChange={(e) => onChange({ clientSecret: e.target.value })}
              />
            )}
          </Field>
          <div className="space-y-1.5">
            <div className="text-[13px] font-medium text-muted">{t("services.tenant")}</div>
            <Segmented
              className="w-full"
              value={["common", "consumers", "organizations"].includes(value.tenant) ? value.tenant : "own"}
              onChange={(tenant) => onChange({ tenant: tenant === "own" ? "" : tenant })}
              options={[
                { value: "own", label: t("services.tenant.own") },
                { value: "organizations", label: t("services.tenant.organizations") },
                { value: "consumers", label: t("services.tenant.consumers") },
                { value: "common", label: t("services.tenant.common") },
              ]}
            />
          </div>
          {!["common", "consumers", "organizations"].includes(value.tenant) && (
            <Field label={t("services.tenantId")} hint={t("services.tenantIdHint")}>
              {(id) => (
                <Input
                  id={id}
                  value={value.tenant}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="00000000-0000-0000-0000-000000000000"
                  onChange={(e) => onChange({ tenant: e.target.value.trim() })}
                  required
                />
              )}
            </Field>
          )}
        </div>
      )}
    </Card>
  );
}

// ---- Users ---------------------------------------------------------------------

export function UsersPage() {
  const { t } = useT();
  const { user: me } = useMe();
  const users = useQuery({ queryKey: ["admin", "users"], queryFn: () => api<User[]>("/admin/users") });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);

  return (
    <div>
      <PageHeader title={t("settings.users")} />
      <div className="mb-4 flex justify-end">
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
          {t("users.add")}
        </Button>
      </div>
      <Card className="divide-y divide-line">
        {users.isLoading && (
          <div className="p-5">
            <Spinner />
          </div>
        )}
        {users.data?.map((u) => (
          <div key={u.id} className="flex items-center gap-3 px-4 py-3.5">
            <Avatar name={u.displayName} userId={u.id} version={u.avatar} className={u.disabled ? "opacity-40" : ""} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[15px] font-semibold">{u.displayName}</span>
                {u.id === me.id && <Badge>{t("users.you")}</Badge>}
                {u.role === "admin" && (
                  <Badge tone="accent">
                    <Shield className="size-3" />
                    {t("users.admin")}
                  </Badge>
                )}
                {u.disabled && <Badge tone="danger">{t("users.disabledBadge")}</Badge>}
                {u.twoFactor && <Badge tone="success">{t("twofa.badge")}</Badge>}
              </div>
              <div className="truncate text-[12.5px] text-subtle">@{u.username}</div>
            </div>
            <button onClick={() => setEditing(u)} className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-fg" aria-label={t("common.edit")}>
              <MoreHorizontal className="size-5" />
            </button>
          </div>
        ))}
      </Card>
      <AddUserModal open={adding} onClose={() => setAdding(false)} />
      {editing && <EditUserModal user={editing} isSelf={editing.id === me.id} onClose={() => setEditing(null)} />}
    </div>
  );
}

function AddUserModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [form, setForm] = useState({ displayName: "", username: "", password: "", admin: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/admin/users", {
        body: { displayName: form.displayName, username: form.username, password: form.password, role: form.admin ? "admin" : "user" },
      });
      await qc.invalidateQueries({ queryKey: ["admin", "users"] });
      setForm({ displayName: "", username: "", password: "", admin: false });
      onClose();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t("users.add")}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t("field.displayName")}>
          {(id) => <Input id={id} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} required />}
        </Field>
        <Field label={t("field.username")}>
          {(id) => (
            <Input
              id={id}
              autoCapitalize="none"
              autoCorrect="off"
              pattern="[a-zA-Z0-9._\-]{2,40}"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              required
            />
          )}
        </Field>
        <Field label={t("field.password")} hint={t("field.passwordHint")}>
          {(id) => (
            <Input id={id} type="password" minLength={10} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
          )}
        </Field>
        <label className="flex items-center justify-between gap-3 text-[14.5px]">
          <span>{t("users.admin")}</span>
          <Toggle checked={form.admin} onChange={(admin) => setForm({ ...form, admin })} />
        </label>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" variant="primary" className="w-full" size="lg" loading={busy}>
          {t("users.add")}
        </Button>
      </form>
    </Modal>
  );
}

function EditUserModal({ user, isSelf, onClose }: { user: User; isSelf: boolean; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["admin", "users"] });
      if (isSelf) await qc.invalidateQueries({ queryKey: ["status"] });
      onClose();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(null);
    }
  }
  const patch = (body: object) => api(`/admin/users/${user.id}`, { method: "PATCH", body });

  return (
    <Modal open onClose={onClose} title={user.displayName}>
      <div className="space-y-5">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run("password", () => patch({ password }));
          }}
        >
          <Field label={t("users.resetPassword")} hint={t("field.passwordHint")}>
            {(id) => <Input id={id} type="password" minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}
          </Field>
          <Button type="submit" size="sm" loading={busy === "password"}>
            {t("common.save")}
          </Button>
        </form>
        <div className="grid gap-2 border-t border-line pt-4">
          <Button
            loading={busy === "role"}
            onClick={() => run("role", () => patch({ role: user.role === "admin" ? "user" : "admin" }))}
          >
            {user.role === "admin" ? t("users.makeUser") : t("users.makeAdmin")}
          </Button>
          {user.twoFactor && (
            <Button
              loading={busy === "2fa"}
              onClick={() => {
                if (confirm(t("twofa.adminResetConfirm", { name: user.displayName }))) {
                  void run("2fa", () => api(`/admin/users/${user.id}/reset-2fa`, { method: "POST" }));
                }
              }}
            >
              {t("twofa.adminReset")}
            </Button>
          )}
          {!isSelf && (
            <Button loading={busy === "disable"} onClick={() => run("disable", () => patch({ disabled: !user.disabled }))}>
              {user.disabled ? t("users.enable") : t("users.disable")}
            </Button>
          )}
          {!isSelf && (
            <Button
              variant="danger"
              loading={busy === "delete"}
              onClick={() => {
                if (confirm(t("users.deleteConfirm", { name: user.displayName }))) {
                  void run("delete", () => api(`/admin/users/${user.id}`, { method: "DELETE" }));
                }
              }}
            >
              {t("common.delete")}
            </Button>
          )}
        </div>
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
    </Modal>
  );
}
