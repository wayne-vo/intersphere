import { useEffect, useState, type ReactNode } from "react";
import { FolderPlus, PanelRightClose, Share2, Star, Upload } from "lucide-react";
import { downloadUrl, fileKind, previewUrl, useFolder, type FileEntry, type FileKind } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { useT, type MessageKey } from "@/lib/i18n";
import { Button, Spinner, cn } from "@/components/ui";
import type { SheetAction } from "./Dialogs";
import { FileIcon, kindStyle } from "./FileThumb";

/** Media query hook (the info panel only appears on wide screens). */
export function useMedia(query: string) {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatch(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return match;
}

const kindLabel: Record<FileKind, MessageKey> = {
  folder: "kind.folder",
  image: "kind.image",
  video: "kind.video",
  audio: "kind.audio",
  pdf: "kind.pdf",
  text: "kind.text",
  markdown: "kind.markdown",
  document: "kind.document",
  spreadsheet: "kind.spreadsheet",
  presentation: "kind.presentation",
  archive: "kind.archive",
  other: "kind.other",
};

function fullDate(ts: number, locale: string) {
  return new Date(ts).toLocaleString(locale, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

interface Props {
  /** Current folder (self entry may be missing on external drives). */
  folderName: string;
  folderPath: string;
  folderSize?: number;
  items: FileEntry[];
  selected: FileEntry[];
  onClose: () => void;
  onSelect: (e: FileEntry) => void;
  onOpen: (e: FileEntry) => void;
  menuActions: (e: FileEntry) => SheetAction[];
  bulkActions: (entries: FileEntry[]) => SheetAction[];
  onUpload: () => void;
  onNewFolder: () => void;
  drive?: string;
}

/** Finder-like info panel on the right (wide desktop screens). */
export function Inspector(p: Props) {
  const { t } = useT();
  return (
    <aside className="sticky top-6 hidden max-h-[calc(100dvh-3rem)] w-[340px] shrink-0 flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-card xl:flex 2xl:w-[380px]">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-line pr-2 pl-5">
        <span className="text-[12px] font-bold tracking-[0.08em] text-subtle uppercase">
          {p.selected.length === 0
            ? t("inspector.thisFolder")
            : p.selected.length === 1
              ? t("inspector.details")
              : t("files.selectedCount", { n: p.selected.length })}
        </span>
        <button onClick={p.onClose} className="rounded-lg p-1.5 text-subtle hover:bg-surface-2 hover:text-fg" title={t("inspector.hide")} aria-label={t("inspector.hide")}>
          <PanelRightClose className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {p.selected.length === 0 ? (
          <FolderSummary {...p} />
        ) : p.selected.length === 1 ? (
          <EntryDetails key={p.selected[0].path} entry={p.selected[0]} actions={p.menuActions(p.selected[0])} onOpen={p.onOpen} />
        ) : (
          <MultiSummary entries={p.selected} actions={p.bulkActions(p.selected)} />
        )}
      </div>
    </aside>
  );
}

// ---- Nothing selected: the folder itself -------------------------------------------------

function FolderSummary({ folderName, folderSize, items, onSelect, onUpload, onNewFolder }: Props) {
  const { t, locale } = useT();
  const files = items.filter((i) => i.type === "file");
  const total = folderSize ?? items.reduce((s, i) => s + i.size, 0);
  const byKind = new Map<FileKind, { n: number; size: number }>();
  for (const i of items) {
    const k = fileKind(i);
    const v = byKind.get(k) ?? { n: 0, size: 0 };
    v.n++;
    v.size += i.size;
    byKind.set(k, v);
  }
  const kinds = [...byKind.entries()].sort((a, b) => b[1].size - a[1].size || b[1].n - a[1].n);
  const recent = [...files].sort((a, b) => b.mtime - a.mtime).slice(0, 6);

  return (
    <div className="space-y-6 p-5">
      <div className="flex items-center gap-3">
        <FileIcon entry={{ type: "dir", mime: "", name: folderName, fileId: null, etag: "", hasPreview: false }} className="size-12" />
        <div className="min-w-0">
          <div className="truncate font-display text-[17px] font-bold">{folderName}</div>
          <div className="text-[13px] text-muted">
            {t("inspector.itemCount", { n: items.length })} · {formatBytes(total, locale)}
          </div>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="text-[13.5px] text-muted">{t("inspector.empty")}</p>
      ) : (
        <section>
          <SectionTitle>{t("inspector.byKind")}</SectionTitle>
          {total > 0 && (
            <div className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-surface-2">
              {kinds.map(([k, v]) => (
                <div key={k} style={{ width: `${(v.size / total) * 100}%`, background: kindStyle[k].color }} title={t(kindLabel[k])} />
              ))}
            </div>
          )}
          <ul className="space-y-1.5">
            {kinds.map(([k, v]) => (
              <li key={k} className="flex items-center gap-2 text-[13px]">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: kindStyle[k].color }} />
                <span className="flex-1 truncate">{t(kindLabel[k])}</span>
                <span className="text-subtle tabular-nums">{v.n}</span>
                <span className="w-20 text-right text-muted tabular-nums">{formatBytes(v.size, locale)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {recent.length > 0 && (
        <section>
          <SectionTitle>{t("inspector.lastChanged")}</SectionTitle>
          <ul className="-mx-2">
            {recent.map((e) => (
              <li key={e.path}>
                <button onClick={() => onSelect(e)} className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-surface-2">
                  <FileIcon entry={e} className="size-8 rounded-lg" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{e.name}</div>
                    <div className="text-[11.5px] text-subtle">{fullDate(e.mtime, locale)}</div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" icon={<Upload className="size-3.5" />} onClick={onUpload}>
          {t("files.upload")}
        </Button>
        <Button size="sm" icon={<FolderPlus className="size-3.5" />} onClick={onNewFolder}>
          {t("files.newFolder")}
        </Button>
      </div>
      <p className="text-[12px] text-subtle">{t("inspector.hint")}</p>
    </div>
  );
}

// ---- One item ------------------------------------------------------------------------------

function EntryDetails({ entry, actions, onOpen }: { entry: FileEntry; actions: SheetAction[]; onOpen: (e: FileEntry) => void }) {
  const { t, locale } = useT();
  const kind = fileKind(entry);
  const parent = entry.path.split("/").filter(Boolean).slice(0, -1).join(" / ") || t("files.root");
  const visible = actions.filter((a) => !a.hidden && a.key !== "open");
  return (
    <div className="space-y-5 p-5">
      <Preview entry={entry} />
      <div>
        <div className="flex items-start gap-1.5">
          <h3 className="min-w-0 flex-1 font-display text-[17px] leading-snug font-bold break-words">{entry.name}</h3>
          {entry.favorite && <Star className="mt-1 size-4 shrink-0 fill-amber-400 text-amber-400" />}
          {entry.shared && <Share2 className="mt-1 size-4 shrink-0 text-accent" />}
        </div>
        <div className="mt-0.5 text-[13px] text-muted">
          {t(kindLabel[kind])}
          {entry.type === "file" || entry.size > 0 ? ` · ${formatBytes(entry.size, locale)}` : ""}
        </div>
      </div>
      <Button variant="primary" className="w-full" onClick={() => onOpen(entry)}>
        {t("common.open")}
      </Button>

      <dl className="space-y-2 text-[13px]">
        {entry.type === "dir" && <FolderContents entry={entry} />}
        <Row label={t("inspector.modified")}>{fullDate(entry.mtime, locale)}</Row>
        <Row label={t("inspector.location")}>{parent}</Row>
        {entry.type === "file" && entry.mime && <Row label={t("inspector.mime")}>{entry.mime}</Row>}
      </dl>

      <ActionList actions={visible} />
    </div>
  );
}

function FolderContents({ entry }: { entry: FileEntry }) {
  const { t } = useT();
  const q = useFolder(entry.path, true, entry.drive);
  const n = q.data?.items.length;
  return <Row label={t("inspector.contents")}>{n === undefined ? "…" : t("inspector.itemCount", { n })}</Row>;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-24 shrink-0 text-subtle">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h4 className="mb-2.5 text-[11.5px] font-bold tracking-[0.08em] text-subtle uppercase">{children}</h4>;
}

function ActionList({ actions }: { actions: SheetAction[] }) {
  return (
    <div className="-mx-2 border-t border-line pt-3">
      {actions.map((a) => (
        <button
          key={a.key}
          onClick={a.onClick}
          className={cn(
            "flex h-9 w-full items-center gap-2.5 rounded-xl px-2 text-left text-[13.5px] font-medium hover:bg-surface-2 [&>svg]:size-4 [&>svg]:shrink-0",
            a.danger ? "text-danger hover:bg-danger-soft" : "text-fg [&>svg]:text-muted",
          )}
        >
          {a.icon}
          <span className="truncate">{a.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Big preview: image/video/audio inline, text as the first lines, otherwise the server thumbnail or icon. */
function Preview({ entry }: { entry: FileEntry }) {
  const kind = fileKind(entry);
  const [failed, setFailed] = useState(false);
  const inline = downloadUrl(entry.path, true, entry.drive);
  const frame = "overflow-hidden rounded-2xl border border-line bg-surface-2";

  if (kind === "video" && entry.type === "file") {
    return <video src={inline} controls preload="metadata" className={cn(frame, "aspect-video w-full bg-black")} />;
  }
  if (kind === "audio" && entry.type === "file") {
    return (
      <div className={cn(frame, "space-y-3 p-4")}>
        <Fallback entry={entry} small />
        <audio src={inline} controls preload="none" className="w-full" />
      </div>
    );
  }
  if ((kind === "text" || kind === "markdown") && entry.size <= 200_000) {
    return <TextPreview url={inline} className={frame} />;
  }
  const thumb = entry.hasPreview && !failed ? previewUrl(entry, 1024, false) : null;
  // External drives have no thumbnails: show small images directly.
  const src = thumb ?? (kind === "image" && entry.drive && entry.size < 15_000_000 && !failed ? inline : null);
  if (src) {
    return (
      <div className={cn(frame, "flex max-h-[320px] items-center justify-center")}>
        <img src={src} alt="" onError={() => setFailed(true)} className="max-h-[320px] w-full object-contain" />
      </div>
    );
  }
  return (
    <div className={cn(frame, "flex aspect-[4/3] items-center justify-center")}>
      <Fallback entry={entry} />
    </div>
  );
}

function Fallback({ entry, small }: { entry: FileEntry; small?: boolean }) {
  const kind = fileKind(entry);
  const { icon: Icon, color } = kindStyle[kind];
  return (
    <div className="flex justify-center" style={{ color }}>
      <Icon className={small ? "size-10" : "size-20"} strokeWidth={1.4} fill={kind === "folder" ? "currentColor" : "none"} fillOpacity={0.22} />
    </div>
  );
}

function TextPreview({ url, className }: { url: string; className: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    fetch(url, { credentials: "same-origin", signal: ctl.signal })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((s) => setText(s.split("\n").slice(0, 80).join("\n")))
      .catch(() => !ctl.signal.aborted && setError(true));
    return () => ctl.abort();
  }, [url]);
  if (error) return null;
  return (
    <div className={cn(className, "relative h-[260px]")}>
      {text === null ? (
        <Spinner />
      ) : (
        <pre className="h-full overflow-hidden p-3.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-muted">{text}</pre>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-surface-2" />
    </div>
  );
}

// ---- Several items -------------------------------------------------------------------------

function MultiSummary({ entries, actions }: { entries: FileEntry[]; actions: SheetAction[] }) {
  const { t, locale } = useT();
  const size = entries.reduce((s, e) => s + e.size, 0);
  const dirs = entries.filter((e) => e.type === "dir").length;
  const files = entries.length - dirs;
  return (
    <div className="space-y-5 p-5">
      <div className="relative mx-auto h-28 w-40">
        {entries.slice(0, 3).map((e, i) => (
          <div
            key={e.path}
            className="absolute inset-0 flex items-center justify-center rounded-2xl border border-line bg-surface-2 shadow-card"
            style={{ transform: `rotate(${(i - 1) * 6}deg) translateY(${i * -2}px)`, zIndex: i }}
          >
            <FileIcon entry={e} className="size-14 rounded-2xl" />
          </div>
        ))}
      </div>
      <dl className="space-y-2 text-[13px]">
        {dirs > 0 && <Row label={t("kind.folder")}>{dirs}</Row>}
        {files > 0 && <Row label={t("inspector.files")}>{files}</Row>}
        <Row label={t("inspector.totalSize")}>{formatBytes(size, locale)}</Row>
      </dl>
      <ActionList actions={actions.filter((a) => !a.hidden)} />
    </div>
  );
}
