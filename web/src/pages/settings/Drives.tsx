import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Cloud, HardDrive, LogIn, Plus, ShieldCheck } from "lucide-react";
import { api, useMe } from "@/lib/api";
import { useDrives, type Drive, type DriveKind } from "@/lib/files";
import { errorMessage, useT, type MessageKey } from "@/lib/i18n";
import { Button, Card, Field, Input, Modal, Notice, PageHeader, Segmented, Spinner, Toggle, cn } from "@/components/ui";

export const DRIVE_KINDS: {
  kind: DriveKind;
  label: string;
  color: string;
  port: number | null;
}[] = [
  { kind: "smb", label: "SMB / Samba", color: "#0ea5e9", port: 445 },
  { kind: "sftp", label: "SFTP (SSH)", color: "#17a673", port: 22 },
  { kind: "webdav", label: "WebDAV", color: "#6d5efc", port: null },
  { kind: "ftp", label: "FTP / FTPS", color: "#f59e0b", port: 21 },
  { kind: "onedrive", label: "OneDrive", color: "#0a64d6", port: null },
];

export const driveColor = (kind: DriveKind) => DRIVE_KINDS.find((k) => k.kind === kind)?.color ?? "#64748b";
export const driveLabel = (kind: DriveKind) => DRIVE_KINDS.find((k) => k.kind === kind)?.label ?? kind;

export function DriveIcon({ kind, className }: { kind: DriveKind; className?: string }) {
  return (
    <span className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-white", className)} style={{ background: driveColor(kind) }}>
      {kind === "onedrive" ? <Cloud className="size-[18px]" strokeWidth={2.2} /> : <HardDrive className="size-[18px]" strokeWidth={2.2} />}
    </span>
  );
}

export function DrivesPage() {
  const { t } = useT();
  const drives = useDrives();
  const [editing, setEditing] = useState<Drive | "new" | null>(null);
  // Back from the Microsoft sign-in: /settings/drives?onedrive=ok|error&reason=…
  const [params, setParams] = useSearchParams();
  const odResult = params.get("onedrive");
  return (
    <div>
      <PageHeader title={t("drives.title")} subtitle={t("drives.subtitle")} />
      {odResult && (
        <div className="mb-4" onClick={() => setParams({}, { replace: true })}>
          <Notice tone={odResult === "ok" ? "success" : "danger"}>
            {odResult === "ok" ? t("onedrive.ok") : t("onedrive.error", { reason: params.get("reason") ?? "?" })}
          </Notice>
        </div>
      )}
      <div className="mb-4 flex justify-end">
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>
          {t("drives.add")}
        </Button>
      </div>
      {drives.isLoading ? (
        <Spinner />
      ) : drives.isError ? (
        <Notice tone="danger">{errorMessage(t, drives.error)}</Notice>
      ) : !drives.data?.length ? (
        <Card className="px-6 py-12 text-center">
          <HardDrive className="mx-auto mb-3 size-9 text-subtle" />
          <p className="font-display text-lg font-bold">{t("drives.empty")}</p>
          <p className="mx-auto mt-1 max-w-sm text-[14px] text-muted">{t("drives.emptyHint")}</p>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          {drives.data.map((d, i) => (
            <div key={d.id} className={cn("flex items-center gap-3 px-4 py-3", i > 0 && "border-t border-line")}>
              <DriveIcon kind={d.kind} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-semibold">{d.name}</div>
                <div className={cn("truncate text-[12.5px]", d.needsLogin ? "text-danger" : "text-subtle")}>
                  {d.needsLogin ? `${t("onedrive.needsLogin")} · ` : ""}
                  {driveLabel(d.kind)} · {d.username ? `${d.username}@` : ""}
                  {d.address}
                  {d.root !== "/" ? d.root : ""}
                </div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setEditing(d)}>
                {t("common.edit")}
              </Button>
              <Link to={`/drives/${d.id}`} className="rounded-lg p-2 text-subtle hover:bg-surface-2 hover:text-fg" aria-label={t("common.open")}>
                <ChevronRight className="size-4" />
              </Link>
            </div>
          ))}
        </Card>
      )}
      {editing && <DriveDialog drive={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

interface Form {
  name: string;
  kind: DriveKind;
  host: string;
  port: string;
  username: string;
  password: string;
  privateKey: string;
  passphrase: string;
  url: string;
  insecureTls: boolean;
  secure: "none" | "explicit" | "implicit";
  share: string;
  domain: string;
  root: string;
  clearPassword: boolean;
  clearKey: boolean;
  resetHostKey: boolean;
}

function initial(d: Drive | null): Form {
  return {
    name: d?.name ?? "",
    kind: d?.kind ?? "smb",
    host: d && d.kind !== "webdav" ? d.address.replace(/^\/\//, "").split("/")[0].replace(/:\d+$/, "") : "",
    port: d?.port ? String(d.port) : "",
    username: d?.username ?? "",
    password: "",
    privateKey: "",
    passphrase: "",
    url: d?.url ?? "",
    insecureTls: d?.insecureTls ?? false,
    secure: d?.secure ?? "explicit",
    share: d?.share ?? "",
    domain: d?.domain ?? "",
    root: d?.root && d.root !== "/" ? d.root : "",
    clearPassword: false,
    clearKey: false,
    resetHostKey: false,
  };
}

function DriveDialog({ drive, onClose }: { drive: Drive | null; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [f, setF] = useState<Form>(() => initial(drive));
  const [tested, setTested] = useState<{ hostKey: string | null } | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    setTested(null);
  };
  const kindInfo = DRIVE_KINDS.find((k) => k.kind === f.kind)!;
  const { services } = useMe();
  const onedriveReady = !!services.onedrive?.enabled;
  const kinds = DRIVE_KINDS.filter((k) => k.kind !== "onedrive" || onedriveReady || drive?.kind === "onedrive");
  const signIn = useMutation({
    mutationFn: () => {
      const q = new URLSearchParams({
        name: f.name.trim(),
        root: f.root.trim() || "/",
        ...(drive ? { driveId: drive.id } : {}),
      });
      return api<{ url: string }>(`/onedrive/start?${q}`);
    },
    onSuccess: (r) => window.location.assign(r.url),
  });

  const body = () => ({
    name: f.name.trim() || (f.kind === "webdav" ? safeHost(f.url) : f.kind === "smb" ? f.share || f.host : f.host) || driveLabel(f.kind),
    kind: f.kind,
    config: {
      host: f.host.trim() || undefined,
      port: f.port ? Number(f.port) : null,
      username: f.username.trim() || undefined,
      password: f.password || undefined,
      privateKey: f.privateKey.trim() || undefined,
      passphrase: f.passphrase || undefined,
      url: f.url.trim() || undefined,
      insecureTls: f.insecureTls,
      secure: f.kind === "ftp" ? f.secure : undefined,
      share: f.share.trim() || undefined,
      domain: f.domain.trim() || undefined,
      root: f.root.trim() || "/",
      clearPassword: f.clearPassword || undefined,
      clearKey: f.clearKey || undefined,
      resetHostKey: f.resetHostKey || undefined,
    },
  });

  const test = useMutation({
    mutationFn: () =>
      api<{ ok: true; hostKey: string | null }>("/drives/test", {
        body: { ...body(), id: drive?.id },
      }),
    onSuccess: (r) => setTested({ hostKey: r.hostKey }),
  });
  const save = useMutation({
    mutationFn: () => (drive ? api(`/drives/${drive.id}`, { method: "PUT", body: body() }) : api("/drives", { body: body() })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["drives"] });
      void qc.invalidateQueries({ queryKey: ["files", "drive"] });
      onClose();
    },
  });
  const del = useMutation({
    mutationFn: () => api(`/drives/${drive!.id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["drives"] });
      onClose();
    },
  });
  const error = test.error ?? save.error ?? del.error ?? signIn.error;
  const onedrive = f.kind === "onedrive";
  const hostKey = tested?.hostKey ?? (f.resetHostKey ? null : drive?.hostKey);

  const text = (
    k: keyof Form,
    label: MessageKey,
    opts: {
      placeholder?: string;
      type?: string;
      optional?: boolean;
      hint?: string;
    } = {},
  ) => (
    <Field label={t(label)} optional={opts.optional ? t("common.optional") : undefined} hint={opts.hint}>
      {(id) => (
        <Input
          id={id}
          type={opts.type ?? "text"}
          value={f[k] as string}
          placeholder={opts.placeholder}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => set(k, e.target.value as never)}
        />
      )}
    </Field>
  );

  const secretHint = (has: boolean | undefined) => (drive && has ? t("drives.keepSecret") : undefined);

  return (
    <Modal open onClose={onClose} title={drive ? drive.name : t("drives.add")}>
      <form
        className="-mx-1 max-h-[68vh] space-y-4 overflow-y-auto px-1 pb-1"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {!drive && (
          <div className="grid grid-cols-2 gap-2">
            {kinds.map((k) => (
              <button
                type="button"
                key={k.kind}
                onClick={() => set("kind", k.kind)}
                className={cn(
                  "flex items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left text-[14px] font-semibold transition",
                  f.kind === k.kind ? "border-accent bg-accent-soft" : "border-line hover:bg-surface-2",
                )}
              >
                <DriveIcon kind={k.kind} className="size-8" />
                {k.label}
              </button>
            ))}
          </div>
        )}

        {text("name", "drives.name", {
          placeholder: t("drives.namePlaceholder"),
          optional: true,
        })}

        {onedrive && (
          <div className="space-y-3">
            {drive?.account && (
              <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface-2 px-3.5 py-2.5 text-[13.5px]">
                <span className="text-muted">{t("onedrive.account")}</span>
                <span className="truncate font-semibold">{drive.account}</span>
              </div>
            )}
            {drive?.needsLogin && <Notice tone="danger">{t("onedrive.needsLogin")}</Notice>}
            {text("root", "drives.root", {
              placeholder: "/",
              optional: true,
              hint: t("drives.rootHint"),
            })}
            <Button
              type="button"
              variant={drive ? "secondary" : "primary"}
              className="w-full"
              icon={<LogIn className="size-4" />}
              loading={signIn.isPending}
              onClick={() => signIn.mutate()}
            >
              {drive ? t("onedrive.reconnect") : t("onedrive.signIn")}
            </Button>
            <p className="text-[12.5px] text-subtle">{t("onedrive.signInHint")}</p>
          </div>
        )}

        {onedrive ? null : f.kind === "webdav" ? (
          text("url", "drives.url", {
            placeholder: "https://dav.example.org/remote.php/dav/files/ich",
            hint: t("drives.urlHint"),
          })
        ) : (
          <div className="grid grid-cols-[1fr_96px] gap-3">
            {text("host", "drives.host", {
              placeholder: f.kind === "smb" ? "nas.local" : "server.example.org",
            })}
            {text("port", "drives.port", {
              placeholder: kindInfo.port ? String(kindInfo.port) : "",
              type: "number",
            })}
          </div>
        )}

        {f.kind === "smb" && (
          <div className="grid grid-cols-2 gap-3">
            {text("share", "drives.share", { placeholder: "Daten" })}
            {text("domain", "drives.domain", {
              placeholder: "WORKGROUP",
              optional: true,
            })}
          </div>
        )}

        {f.kind === "ftp" && (
          <div className="space-y-1.5">
            <div className="text-[13px] font-medium text-muted">{t("drives.encryption")}</div>
            <Segmented
              className="w-full"
              value={f.secure}
              onChange={(v) => set("secure", v)}
              options={[
                { value: "explicit", label: "FTPES" },
                { value: "implicit", label: "FTPS" },
                { value: "none", label: t("drives.unencrypted") },
              ]}
            />
            {f.secure === "none" && <p className="text-[12.5px] text-danger">{t("drives.unencryptedWarning")}</p>}
          </div>
        )}

        {!onedrive && (
          <>
            <div className="grid grid-cols-2 gap-3">
              {text("username", "field.username", {
                optional: f.kind === "smb" || f.kind === "ftp",
              })}
              {text("password", "field.password", {
                type: "password",
                optional: true,
                hint: secretHint(drive?.hasPassword),
              })}
            </div>
            {drive?.hasPassword && (
              <label className="flex items-center gap-2 text-[13px] text-muted">
                <input type="checkbox" checked={f.clearPassword} onChange={(e) => set("clearPassword", e.target.checked)} />
                {t("drives.clearPassword")}
              </label>
            )}
          </>
        )}

        {f.kind === "sftp" && (
          <>
            <Field label={t("drives.privateKey")} optional={t("common.optional")} hint={secretHint(drive?.hasKey) ?? t("drives.privateKeyHint")}>
              {(id) => (
                <textarea
                  id={id}
                  value={f.privateKey}
                  onChange={(e) => set("privateKey", e.target.value)}
                  rows={3}
                  spellCheck={false}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  className="w-full rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 font-mono text-[12px] outline-none focus:border-accent focus:ring-4 focus:ring-accent-soft"
                />
              )}
            </Field>
            {(f.privateKey || drive?.hasKey) &&
              text("passphrase", "drives.passphrase", {
                type: "password",
                optional: true,
              })}
            {drive?.hasKey && (
              <label className="flex items-center gap-2 text-[13px] text-muted">
                <input type="checkbox" checked={f.clearKey} onChange={(e) => set("clearKey", e.target.checked)} />
                {t("drives.clearKey")}
              </label>
            )}
          </>
        )}

        {!onedrive &&
          text("root", "drives.root", {
            placeholder: "/",
            optional: true,
            hint: t("drives.rootHint"),
          })}

        {(f.kind === "webdav" || f.kind === "ftp") && (
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-medium">{t("services.insecureTls")}</div>
              <div className="text-[12.5px] text-subtle">{t("drives.insecureTlsHint")}</div>
            </div>
            <Toggle checked={f.insecureTls} onChange={(v) => set("insecureTls", v)} />
          </div>
        )}

        {f.kind === "sftp" && hostKey && (
          <div className="flex items-start gap-2.5 rounded-2xl bg-surface-2 p-3 text-[12.5px]">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{t("drives.hostKey")}</div>
              <div className="break-all font-mono text-subtle">{hostKey}</div>
              {drive?.hostKey && !f.resetHostKey && (
                <button type="button" className="mt-1 font-semibold text-accent" onClick={() => set("resetHostKey", true)}>
                  {t("drives.resetHostKey")}
                </button>
              )}
            </div>
          </div>
        )}

        {tested && <Notice tone="success">{t("drives.testOk")}</Notice>}
        {error && <Notice tone="danger">{driveError(t, error)}</Notice>}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {drive && (
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={del.isPending}
              onClick={() => confirm(t("drives.deleteConfirm", { name: drive.name })) && del.mutate()}
            >
              {t("common.delete")}
            </Button>
          )}
          {!(onedrive && !drive) && (
            <div className="ml-auto flex gap-2">
              <Button type="button" variant="ghost" loading={test.isPending} onClick={() => test.mutate()}>
                {t("drives.test")}
              </Button>
              <Button type="submit" variant="primary" loading={save.isPending}>
                {t("common.save")}
              </Button>
            </div>
          )}
        </div>
        {!(onedrive && !drive) && <p className="text-[12px] text-subtle">{t("drives.saveHint")}</p>}
      </form>
    </Modal>
  );
}

function safeHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** Drive errors carry a detail code (auth_failed, host_key_mismatch …) that says more than the generic one. */
export function driveError(t: ReturnType<typeof useT>["t"], err: unknown) {
  const detail = (err as { detail?: string } | null)?.detail;
  const key = `drives.error.${detail}` as MessageKey;
  const known = [
    "onedrive_signin",
    "throttled",
    "quota_exceeded",
    "auth_failed",
    "host_key_mismatch",
    "smbclient_missing",
    "missing_host",
    "missing_share",
    "missing_url",
    "invalid_url",
    "invalid_name",
    "copy_unsupported",
    "too_many_files",
  ];
  if (detail && known.includes(detail)) return t(key);
  return errorMessage(t, err);
}
