import { useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, FolderClosed, Sparkles, Tag } from "lucide-react";
import { api, useConnections } from "@/lib/api";
import { areaPalette, areasKey, useAreaSuggestions, type Area, type AreaInput, type AreaSuggestion } from "@/lib/areas";
import { useFolder } from "@/lib/files";
import { errorMessage, useT } from "@/lib/i18n";
import { usePaperlessMeta } from "@/lib/paperless";
import { useAlbums } from "@/lib/photos";
import { Button, Field, Input, Modal, Notice, Spinner, cn } from "@/components/ui";

function useConnected() {
  const connections = useConnections();
  return (s: string) => !!connections.data?.find((c) => c.service === s && c.connected);
}

const selectClass =
  "h-11 w-full rounded-xl border border-line bg-surface-2 px-3 text-[15px] text-fg outline-none transition focus:border-accent focus:ring-4 focus:ring-accent-soft";

// ---- Create / edit ----------------------------------------------------------------------------

export function AreaEditor({ area, onClose, onSaved }: { area?: Area; onClose: () => void; onSaved?: (a: Area) => void }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const connected = useConnected();
  const meta = usePaperlessMeta(connected("paperless"));
  const root = useFolder("/", connected("nextcloud"));
  const albums = useAlbums(connected("immich"));
  const [form, setForm] = useState<AreaInput>({
    name: area?.name ?? "",
    color: area?.color ?? areaPalette[0],
    ncPath: area?.ncPath ?? null,
    paperlessTag: area?.paperlessTag ?? null,
    immichAlbum: area?.immichAlbum ?? null,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const folders = useMemo(
    () => (root.data?.items ?? []).filter((i) => i.type === "dir").sort((a, b) => a.name.localeCompare(b.name, locale)),
    [root.data, locale],
  );
  const tags = useMemo(() => (meta.data?.tags ?? []).filter((x) => !x.isInbox).sort((a, b) => a.name.localeCompare(b.name, locale)), [meta.data, locale]);
  // A folder deeper than the top level is kept as a free choice.
  const customPath = form.ncPath && !folders.some((f) => f.path === form.ncPath);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = area
        ? await api<Area>(`/areas/${area.id}`, { method: "PATCH", body: form })
        : await api<Area>("/areas", { body: form });
      await qc.invalidateQueries({ queryKey: areasKey });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  }

  const pickTag = (id: number | null) => {
    const tag = meta.data?.tags.find((x) => x.id === id);
    setForm((f) => ({
      ...f,
      paperlessTag: id,
      // A new area takes its name from the tag if nothing was typed yet.
      name: !area && !f.name && tag ? tag.name : f.name,
    }));
  };

  return (
    <Modal open onClose={onClose} title={area ? t("areas.edit") : t("areas.new")}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t("areas.name")}>
          {(id) => <Input id={id} value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} required />}
        </Field>
        <div className="space-y-2">
          <div className="text-[13px] font-medium text-muted">{t("areas.color")}</div>
          <div className="flex flex-wrap gap-2">
            {[...new Set([...areaPalette, form.color])].map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c}
                onClick={() => setForm({ ...form, color: c })}
                className={cn("flex size-8 items-center justify-center rounded-full ring-offset-2 ring-offset-surface transition", form.color === c && "ring-2 ring-fg")}
                style={{ background: c }}
              >
                {form.color === c && <Check className="size-4 text-white mix-blend-difference" />}
              </button>
            ))}
          </div>
        </div>

        {connected("paperless") && (
          <Field label={t("areas.tag")} hint={t("areas.tagHint")}>
            {(id) => (
              <select id={id} className={selectClass} value={form.paperlessTag ?? ""} onChange={(e) => pickTag(e.target.value ? Number(e.target.value) : null)}>
                <option value="">{t("areas.none")}</option>
                {tags.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} ({x.count})
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {connected("nextcloud") && (
          <Field label={t("areas.folder")} hint={t("areas.folderHint")}>
            {(id) => (
              <div className="space-y-2">
                <select
                  id={id}
                  className={selectClass}
                  value={customPath ? "__custom" : (form.ncPath ?? "")}
                  onChange={(e) => setForm({ ...form, ncPath: e.target.value === "__custom" ? form.ncPath || "/" : e.target.value || null })}
                >
                  <option value="">{t("areas.none")}</option>
                  {folders.map((f) => (
                    <option key={f.path} value={f.path}>
                      {f.name}
                    </option>
                  ))}
                  <option value="__custom">{t("areas.otherFolder")}</option>
                </select>
                {customPath && (
                  <Input value={form.ncPath ?? ""} onChange={(e) => setForm({ ...form, ncPath: e.target.value })} placeholder="/Ordner/Unterordner" autoCapitalize="none" />
                )}
              </div>
            )}
          </Field>
        )}
        {connected("immich") && (
          <Field label={t("areas.album")}>
            {(id) => (
              <select id={id} className={selectClass} value={form.immichAlbum ?? ""} onChange={(e) => setForm({ ...form, immichAlbum: e.target.value || null })}>
                <option value="">{t("areas.none")}</option>
                {(albums.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          {t("common.save")}
        </Button>
      </form>
    </Modal>
  );
}

// ---- Suggestions --------------------------------------------------------------------------------

const keyOf = (s: AreaSuggestion) => `${s.paperlessTag ?? ""}|${s.ncPath ?? ""}`;

export function AreaSuggestions({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const suggestions = useAreaSuggestions(true);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const items = suggestions.data?.items ?? [];
  const selected = picked ?? new Set(items.filter((s) => s.recommended).map(keyOf));
  const toggle = (k: string) => {
    const next = new Set(selected);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setPicked(next);
  };
  const tagItems = items.filter((s) => s.source === "tag");
  const folderItems = items.filter((s) => s.source === "folder");

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const chosen = items.filter((s) => selected.has(keyOf(s)));
      await api("/areas/bulk", {
        body: { items: chosen.map((s) => ({ name: s.name, color: s.color, ncPath: s.ncPath, paperlessTag: s.paperlessTag, immichAlbum: null })) },
      });
      await qc.invalidateQueries({ queryKey: areasKey });
      onClose();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  }

  const row = (s: AreaSuggestion) => {
    const k = keyOf(s);
    const on = selected.has(k);
    return (
      <li key={k}>
        <button
          type="button"
          onClick={() => toggle(k)}
          className={cn(
            "flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition",
            on ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-line-strong",
          )}
        >
          <span className="size-8 shrink-0 rounded-xl" style={{ background: s.color }} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14.5px] font-semibold">{s.name}</span>
            <span className="flex flex-wrap items-center gap-x-2.5 text-[12px] text-subtle">
              {s.paperlessTag && (
                <span className="inline-flex items-center gap-1">
                  <Tag className="size-3" />
                  {t(s.documents === 1 ? "areas.docOne" : "areas.docMany", { n: s.documents })}
                </span>
              )}
              {s.ncPath && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <FolderClosed className="size-3" />
                  <span className="truncate">{s.ncPath}</span>
                </span>
              )}
            </span>
          </span>
          <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border", on ? "border-accent bg-accent text-white" : "border-line-strong")}>
            {on && <Check className="size-3.5" />}
          </span>
        </button>
      </li>
    );
  };

  return (
    <Modal open onClose={onClose} title={t("areas.suggestTitle")}>
      <div className="space-y-4">
        <p className="text-[14px] text-muted">{t("areas.suggestIntro")}</p>
        {suggestions.isLoading ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : items.length === 0 ? (
          <Notice tone="info">{t("areas.suggestNone")}</Notice>
        ) : (
          <div className="-mx-1 max-h-[52vh] space-y-4 overflow-y-auto px-1">
            {tagItems.length > 0 && (
              <div className="space-y-2">
                <div className="text-[12px] font-bold tracking-wider text-subtle uppercase">{t("areas.fromTags")}</div>
                <ul className="space-y-2">{tagItems.map(row)}</ul>
              </div>
            )}
            {folderItems.length > 0 && (
              <div className="space-y-2">
                <div className="text-[12px] font-bold tracking-wider text-subtle uppercase">{t("areas.fromFolders")}</div>
                <ul className="space-y-2">{folderItems.map(row)}</ul>
              </div>
            )}
          </div>
        )}
        {suggestions.data?.errors && Object.keys(suggestions.data.errors).length > 0 && (
          <Notice tone="danger">{t("areas.suggestPartial", { services: Object.keys(suggestions.data.errors).map((s) => t(`service.${s}` as "service.nextcloud")).join(", ") })}</Notice>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
        <Button variant="primary" size="lg" className="w-full" icon={<Sparkles className="size-4" />} loading={busy} disabled={selected.size === 0} onClick={create}>
          {t("areas.suggestCreate", { n: selected.size })}
        </Button>
      </div>
    </Modal>
  );
}
