import { useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { Logo } from "@/components/Shell";
import { Button, Field, Input, Notice } from "@/components/ui";

function AuthFrame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-5 py-10 pt-safe">
      <div className="w-full max-w-[400px] animate-fade-up">
        <div className="mb-8 flex items-center gap-3">
          <Logo className="size-11 rounded-[14px]" />
          <span className="font-display text-2xl font-extrabold tracking-tight">NexDesk</span>
        </div>
        <h1 className="font-display text-[30px] leading-tight font-extrabold tracking-tight">{title}</h1>
        <p className="mt-1.5 mb-7 text-[15px] text-muted">{subtitle}</p>
        <div className="rounded-[28px] border border-line bg-surface p-5 shadow-card sm:p-6">{children}</div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/login", { body: { username, password } });
      await qc.invalidateQueries();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={t("login.title")} subtitle={t("login.subtitle")}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t("field.username")}>
          {(id) => (
            <Input id={id} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" required />
          )}
        </Field>
        <Field label={t("field.password")}>
          {(id) => (
            <Input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          )}
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          {t("login.submit")}
        </Button>
      </form>
    </AuthFrame>
  );
}

export function SetupPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const [form, setForm] = useState({ displayName: "", username: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/setup", { body: form });
      await qc.invalidateQueries();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={t("setup.title")} subtitle={t("setup.subtitle")}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t("field.displayName")}>
          {(id) => (
            <Input id={id} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} autoComplete="name" required />
          )}
        </Field>
        <Field label={t("field.username")}>
          {(id) => (
            <Input
              id={id}
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              pattern="[a-zA-Z0-9._\-]{2,40}"
              required
            />
          )}
        </Field>
        <Field label={t("field.password")} hint={t("field.passwordHint")}>
          {(id) => (
            <Input
              id={id}
              type="password"
              minLength={10}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              autoComplete="new-password"
              required
            />
          )}
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          {t("setup.submit")}
        </Button>
      </form>
    </AuthFrame>
  );
}
