import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAlbums } from "@/lib/photos";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Copy, Folder, Link2, Lock, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { filesKey, fsBase, joinPath, parentOf, sortEntries, useFolder, type FileEntry, type Share } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { Button, Input, Modal, Notice, Segmented, Spinner, Toggle, cn } from "@/components/ui";
import { FileIcon } from "./FileThumb";

// ---- Action sheet ----------------------------------------------------------------

export interface SheetAction {
  key: string;
  label: string;
  icon: ReactNode;
  onClick: () => void;
  danger?: boolean;
  hidden?: boolean;
}

/**
 * Menu sheet for one item – or, with `entries` (several marked items), for all of them:
 * then the head shows the number and total size instead of one file's details.
 */
export function ActionSheet({
  entry,
  entries,
  actions,
  onClose,
  title,
}: {
  entry: FileEntry;
  entries?: FileEntry[];
  actions: SheetAction[];
  onClose: () => void;
  title?: string;
}) {
  const { t, locale } = useT();
  const many = entries && entries.length > 1 ? entries : null;
  return (
    <Modal open onClose={onClose} title={title ?? (many ? t("files.selectedCount", { n: many.length }) : entry.name)}>
      <div className="-mt-2 mb-4 flex items-center gap-3">
        <div className="relative size-12 shrink-0">
          {many && <FileIcon entry={many[1]} className="absolute inset-0 size-12 translate-x-1 -translate-y-1 rotate-6 opacity-60" />}
          <FileIcon entry={entry} className="relative size-12" />
        </div>
        <div className="min-w-0 text-[13px] text-subtle">
          {many ? (
            <>
              <div className="truncate">{many.map((e) => e.name).join(", ")}</div>
              <div>{formatBytes(many.reduce((sum, e) => sum + (e.size || 0), 0), locale)}</div>
            </>
          ) : (
            <>
              {entry.type === "file" && <div>{formatBytes(entry.size, locale)}</div>}
              <div>{new Date(entry.mtime).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</div>
            </>
          )}
        </div>
      </div>
      <div className="overflow-hidden rounded-2xl border border-line">
        {actions
          .filter((a) => !a.hidden)
          .map((a, i) => (
            <button
              key={a.key}
              onClick={() => {
                onClose();
                a.onClick();
              }}
              className={cn(
                "flex h-13 w-full items-center gap-3 px-4 text-left text-[15px] font-medium transition hover:bg-surface-2",
                i > 0 && "border-t border-line",
                a.danger ? "text-danger" : "text-fg",
              )}
            >
              <span className={cn("[&>svg]:size-[18px]", a.danger ? "text-danger" : "text-muted")}>{a.icon}</span>
              {a.label}
            </button>
          ))}
      </div>
    </Modal>
  );
}

// ---- Name dialog (new folder / rename) -------------------------------------------

export function NameDialog({
  title,
  initial = "",
  submitLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  initial?: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useT();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Preselect the name without the extension, like Finder.
    const input = document.querySelector<HTMLInputElement>("#intersphere-name-input");
    if (input && initial) {
      const dot = initial.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : initial.length);
    }
  }, [initial]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n || n.includes("/")) return setError(t("files.invalidName"));
    setBusy(true);
    setError(null);
    try {
      await onSubmit(n);
      onClose();
    } catch (err) {
      setError((err as { code?: string }).code === "conflict" ? t("files.exists") : errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={title}>
      <form onSubmit={submit} className="space-y-4">
        <Input id="intersphere-name-input" value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="none" autoCorrect="off" required />
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ---- Folder picker (move / copy) -------------------------------------------------

export function MoveDialog({
  entries,
  mode,
  onClose,
  onDone,
}: {
  entries: FileEntry[];
  /** toNextcloud: copy from an external drive into a Nextcloud folder. */
  mode: "move" | "copy" | "toNextcloud";
  onClose: () => void;
  onDone: (targetDir: string) => void;
}) {
  const { t } = useT();
  const source = entries[0].drive;
  // The folder list shows the target: the same place, or Nextcloud when copying over.
  const browse = mode === "toNextcloud" ? undefined : source;
  const start = mode === "toNextcloud" ? "/" : parentOf(entries[0].path);
  const [dir, setDir] = useState(start);
  const folder = useFolder(dir, true, browse);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const moving = new Set(mode === "toNextcloud" ? [] : entries.map((e) => e.path));
  const dirs = sortEntries(folder.data?.items.filter((i) => i.type === "dir") ?? [], "name", 1);
  const invalid =
    mode !== "toNextcloud" && (entries.some((e) => dir === e.path || dir.startsWith(e.path + "/")) || (mode === "move" && dir === start));

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (mode === "toNextcloud") {
        await api(`${fsBase(source)}/to-nextcloud`, { body: { paths: entries.map((e) => e.path), dir } });
      } else {
        for (const e of entries) {
          await api(`${fsBase(source)}/move`, { body: { from: e.path, to: joinPath(dir, e.name), copy: mode === "copy" } });
        }
      }
      onDone(dir);
      onClose();
    } catch (err) {
      setError((err as { code?: string }).code === "conflict" ? t("files.exists") : errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  }

  const crumbs = dir.split("/").filter(Boolean);

  return (
    <Modal open onClose={onClose} title={mode === "move" ? t("files.moveTo") : mode === "toNextcloud" ? t("drives.toNextcloud") : t("files.copyTo")}>
      <div className="mb-2 flex min-h-8 items-center gap-1 text-[13.5px]">
        {dir !== "/" && (
          <button onClick={() => setDir(parentOf(dir))} className="mr-1 rounded-lg p-1 text-accent hover:bg-surface-2" aria-label={t("common.back")}>
            <ChevronLeft className="size-4" />
          </button>
        )}
        <span className="truncate font-semibold">{crumbs.length ? crumbs[crumbs.length - 1] : t("files.root")}</span>
      </div>
      <div className="no-scrollbar h-72 overflow-y-auto rounded-2xl border border-line">
        {folder.isLoading ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : dirs.length === 0 ? (
          <div className="p-6 text-center text-[13.5px] text-subtle">{t("files.noSubfolders")}</div>
        ) : (
          dirs.map((d, i) => (
            <button
              key={d.path}
              disabled={moving.has(d.path)}
              onClick={() => setDir(d.path)}
              className={cn("flex h-12 w-full items-center gap-3 px-3 text-left hover:bg-surface-2 disabled:opacity-40", i > 0 && "border-t border-line")}
            >
              <Folder className="size-5 text-accent" fill="currentColor" fillOpacity={0.2} />
              <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium">{d.name}</span>
              <ChevronRight className="size-4 text-subtle" />
            </button>
          ))
        )}
      </div>
      {error && (
        <div className="mt-3">
          <Notice tone="danger">{error}</Notice>
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button variant="primary" loading={busy} disabled={invalid} onClick={submit}>
          {mode === "move" ? t("files.moveHere") : t("files.copyHere")}
        </Button>
      </div>
    </Modal>
  );
}

// ---- Share dialog ----------------------------------------------------------------

const PERM_READ = 1;
const PERM_UPLOAD_ONLY = 4;
const PERM_EDIT_FOLDER = 15; // read + update + create + delete

export function ShareDialog({ entry, onClose }: { entry: FileEntry; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const shares = useQuery({
    queryKey: filesKey.sharesFor(entry.path),
    queryFn: () => api<Share[]>(`/files/shares?path=${encodeURIComponent(entry.path)}`),
  });
  const links = shares.data?.filter((s) => s.shareType === 3) ?? [];
  const people = shares.data?.filter((s) => s.shareType !== 3) ?? [];
  const [creating, setCreating] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["files", "shares"] });
    void qc.invalidateQueries({ queryKey: ["files", "folder", parentOf(entry.path)] });
  };

  return (
    <Modal open onClose={onClose} title={t("files.shareTitle", { name: entry.name })}>
      {shares.isLoading ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {links.map((s) => (
            <LinkCard key={s.id} share={s} isFolder={entry.type === "dir"} onChange={refresh} />
          ))}
          {creating || links.length === 0 ? (
            <NewLink entry={entry} onCreated={() => (setCreating(false), refresh())} onCancel={links.length ? () => setCreating(false) : undefined} />
          ) : (
            <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
              {t("files.newLink")}
            </Button>
          )}
          {people.length > 0 && (
            <div>
              <div className="mb-2 text-[12px] font-bold tracking-[0.08em] text-subtle uppercase">{t("files.sharedWith")}</div>
              <ul className="space-y-1 text-[14px]">
                {people.map((p) => (
                  <li key={p.id} className="truncate">
                    {p.shareWithName ?? p.shareWith}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function permOptions(isFolder: boolean, t: ReturnType<typeof useT>["t"]) {
  const opts = [{ value: String(PERM_READ), label: t("files.permView") }];
  if (isFolder) {
    opts.push({ value: String(PERM_EDIT_FOLDER), label: t("files.permEdit") });
    opts.push({ value: String(PERM_UPLOAD_ONLY), label: t("files.permDrop") });
  }
  return opts;
}

function NewLink({ entry, onCreated, onCancel }: { entry: FileEntry; onCreated: () => void; onCancel?: () => void }) {
  const { t } = useT();
  const [perm, setPerm] = useState(String(PERM_READ));
  const [usePw, setUsePw] = useState(false);
  const [password, setPassword] = useState("");
  const [useExp, setUseExp] = useState(false);
  const [exp, setExp] = useState(() => new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10));
  const create = useMutation({
    mutationFn: () =>
      api<Share>("/files/shares", {
        body: {
          path: entry.path,
          permissions: Number(perm),
          password: usePw && password ? password : undefined,
          expireDate: useExp ? exp : undefined,
        },
      }),
    onSuccess: async (s) => {
      if (s.url) await navigator.clipboard?.writeText(s.url).catch(() => undefined);
      onCreated();
    },
  });

  return (
    <div className="space-y-4 rounded-2xl border border-line p-4">
      {entry.type === "dir" && (
        <Segmented className="w-full" value={perm} onChange={setPerm} options={permOptions(true, t)} />
      )}
      <label className="flex items-center justify-between gap-3 text-[14.5px]">
        <span className="flex items-center gap-2">
          <Lock className="size-4 text-muted" />
          {t("files.passwordProtect")}
        </span>
        <Toggle checked={usePw} onChange={setUsePw} />
      </label>
      {usePw && <Input type="text" autoComplete="off" placeholder={t("field.password")} value={password} onChange={(e) => setPassword(e.target.value)} />}
      <label className="flex items-center justify-between gap-3 text-[14.5px]">
        <span>{t("files.expires")}</span>
        <Toggle checked={useExp} onChange={setUseExp} />
      </label>
      {useExp && <Input type="date" value={exp} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setExp(e.target.value)} />}
      {create.error && <Notice tone="danger">{(create.error as { detail?: string }).detail || errorMessage(t, create.error)}</Notice>}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        )}
        <Button variant="primary" icon={<Link2 className="size-4" />} loading={create.isPending} onClick={() => create.mutate()}>
          {t("files.createLink")}
        </Button>
      </div>
    </div>
  );
}

function LinkCard({ share, isFolder, onChange }: { share: Share; isFolder: boolean; onChange: () => void }) {
  const { t, locale } = useT();
  const [copied, setCopied] = useState(false);
  const update = useMutation({
    mutationFn: (body: object) => api(`/files/shares/${share.id}`, { method: "PATCH", body }),
    onSuccess: onChange,
  });
  const remove = useMutation({ mutationFn: () => api(`/files/shares/${share.id}`, { method: "DELETE" }), onSuccess: onChange });
  const permValue = share.permissions === PERM_UPLOAD_ONLY ? PERM_UPLOAD_ONLY : share.permissions > PERM_READ ? PERM_EDIT_FOLDER : PERM_READ;

  return (
    <div className="space-y-3 rounded-2xl border border-line bg-surface-2 p-4">
      <div className="flex items-center gap-2">
        <Link2 className="size-4 shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-muted">{share.url}</span>
        <Button
          size="sm"
          variant={copied ? "secondary" : "primary"}
          icon={copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          onClick={async () => {
            if (share.url) await navigator.clipboard?.writeText(share.url).catch(() => undefined);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? t("files.copied") : t("files.copy")}
        </Button>
      </div>
      {isFolder && (
        <Segmented
          className="w-full"
          value={String(permValue)}
          onChange={(v) => update.mutate({ permissions: Number(v) })}
          options={permOptions(true, t)}
        />
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-subtle">
        {share.hasPassword && (
          <span className="flex items-center gap-1">
            <Lock className="size-3.5" /> {t("files.passwordSet")}
          </span>
        )}
        {share.expiration && <span>{t("files.expiresOn", { date: new Date(share.expiration).toLocaleDateString(locale) })}</span>}
        <button className="ml-auto flex items-center gap-1 font-semibold text-danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
          <Trash2 className="size-3.5" /> {t("files.removeLink")}
        </button>
      </div>
    </div>
  );
}

// ---- Context menu (desktop) --------------------------------------------------------

/** Small menu at the mouse pointer, the desktop counterpart of the action sheet. */
export function ContextMenu({ x, y, actions, onClose, title }: { x: number; y: number; actions: SheetAction[]; onClose: () => void; title?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
    el.querySelector<HTMLElement>("button")?.focus();
  }, [x, y]);
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof MouseEvent && ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const buttons = Array.from(ref.current?.querySelectorAll<HTMLElement>("button") ?? []);
        const i = buttons.indexOf(document.activeElement as HTMLElement);
        buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  const visible = actions.filter((a) => !a.hidden);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={pos}
      className="fixed z-[80] min-w-56 overflow-hidden rounded-2xl border border-line bg-surface p-1.5 shadow-float animate-fade-up"
      onContextMenu={(e) => e.preventDefault()}
    >
      {title && <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-[0.08em] text-subtle uppercase">{title}</div>}
      {visible.map((a) => (
        <Fragment key={a.key}>
          {a.danger && <div className="my-1 border-t border-line" />}
          <button
            role="menuitem"
            onClick={() => {
              onClose();
              a.onClick();
            }}
            className={cn(
              "flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-[13.5px] font-medium outline-none hover:bg-surface-2 focus-visible:bg-surface-2",
              a.danger ? "text-danger" : "text-fg",
            )}
          >
            <span className={cn("[&>svg]:size-4", a.danger ? "text-danger" : "text-muted")}>{a.icon}</span>
            {a.label}
          </button>
        </Fragment>
      ))}
    </div>,
    document.body,
  );
}

// ---- Photos target -----------------------------------------------------------------

/** "Zu Fotos": optional album, then upload to Immich. */
export function PhotoTargetDialog({ name, onPick, onClose }: { name: string; onPick: (albumId: string | null) => void; onClose: () => void }) {
  const { t } = useT();
  const albums = useAlbums();
  const [album, setAlbum] = useState("");
  return (
    <Modal open onClose={onClose} title={t("photos.toPhotos")}>
      <div className="space-y-4">
        <p className="truncate text-[14px] font-semibold">{name}</p>
        <label className="block space-y-1.5">
          <span className="text-[13px] font-medium text-muted">{t("areas.album")}</span>
          <select
            value={album}
            onChange={(e) => setAlbum(e.target.value)}
            className="h-11 w-full rounded-xl border border-line bg-surface-2 px-3 text-[15px] text-fg outline-none focus:border-accent"
          >
            <option value="">{t("photos.noAlbum")}</option>
            {(albums.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <Notice tone="info">{t("photos.toPhotosHint")}</Notice>
        <Button
          variant="primary"
          size="lg"
          className="w-full"
          onClick={() => {
            onPick(album || null);
            onClose();
          }}
        >
          {t("photos.toPhotos")}
        </Button>
      </div>
    </Modal>
  );
}
