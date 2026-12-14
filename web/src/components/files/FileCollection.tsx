import { useRef, type MouseEvent, type ReactNode } from "react";
import { MoreHorizontal, Share2, Star } from "lucide-react";
import { type FileEntry } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/components/ui";
import { FileIcon, FileTile } from "./FileThumb";

export type ViewMode = "grid" | "list";

interface Props {
  items: FileEntry[];
  mode: ViewMode;
  onOpen: (e: FileEntry) => void;
  onMenu: (e: FileEntry) => void;
  /** Show the parent folder under the name (recent, favourites, search). */
  showPath?: boolean;
}

/** Long-press (touch) and right-click both open the item menu. */
function usePressMenu(onMenu: () => void) {
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  return {
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      onMenu();
    },
    onTouchStart: () => {
      fired.current = false;
      timer.current = window.setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(10);
        onMenu();
      }, 480);
    },
    onTouchMove: () => timer.current && window.clearTimeout(timer.current),
    onTouchEnd: (e: React.TouchEvent) => {
      if (timer.current) window.clearTimeout(timer.current);
      if (fired.current) e.preventDefault();
    },
    wasLongPress: () => fired.current,
  };
}

function relativeDate(ts: number, locale: string) {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const yesterday = new Date(now.getTime() - 864e5).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `${locale === "de" ? "Heute" : "Today"}, ${time}`;
  if (yesterday) return `${locale === "de" ? "Gestern" : "Yesterday"}, ${time}`;
  return d.toLocaleDateString(locale, { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

function parentLabel(path: string, rootLabel: string) {
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  return parts.length ? parts.join(" / ") : rootLabel;
}

export function FileCollection({ items, mode, onOpen, onMenu, showPath }: Props) {
  if (mode === "grid") {
    const dirs = items.filter((i) => i.type === "dir");
    const files = items.filter((i) => i.type !== "dir");
    return (
      <div className="space-y-6">
        {dirs.length > 0 && (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {dirs.map((e) => (
              <FolderCard key={e.path} entry={e} onOpen={onOpen} onMenu={onMenu} />
            ))}
          </div>
        )}
        {files.length > 0 && (
          <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {files.map((e) => (
              <GridItem key={e.path} entry={e} onOpen={onOpen} onMenu={onMenu} showPath={showPath} />
            ))}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
      {items.map((e, i) => (
        <ListItem key={e.path} entry={e} onOpen={onOpen} onMenu={onMenu} showPath={showPath} first={i === 0} />
      ))}
    </div>
  );
}

function Badges({ entry }: { entry: FileEntry }) {
  return (
    <>
      {entry.favorite && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-400" />}
      {entry.shared && <Share2 className="size-3.5 shrink-0 text-accent" />}
    </>
  );
}

function Meta({ entry, showPath }: { entry: FileEntry; showPath?: boolean }): ReactNode {
  const { t, locale } = useT();
  const parts = [];
  if (showPath) parts.push(parentLabel(entry.path, t("files.root")));
  if (entry.type === "file" || entry.size > 0) parts.push(formatBytes(entry.size, locale));
  parts.push(relativeDate(entry.mtime, locale));
  return parts.join(" · ");
}

function FolderCard({ entry, onOpen, onMenu }: { entry: FileEntry; onOpen: Props["onOpen"]; onMenu: Props["onMenu"] }) {
  const { t, locale } = useT();
  const press = usePressMenu(() => onMenu(entry));
  return (
    <div className="group relative flex min-w-0 items-center rounded-2xl border border-line bg-surface shadow-card transition hover:border-line-strong">
      <button
        className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left active:scale-[0.99]"
        onClick={() => !press.wasLongPress() && onOpen(entry)}
        onContextMenu={press.onContextMenu}
        onTouchStart={press.onTouchStart}
        onTouchMove={press.onTouchMove}
        onTouchEnd={press.onTouchEnd}
      >
        <FileIcon entry={entry} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-[14px] font-semibold">{entry.name}</span>
            <Badges entry={entry} />
          </div>
          <div className="truncate text-[12px] text-subtle">{formatBytes(entry.size, locale)}</div>
        </div>
      </button>
      <button onClick={() => onMenu(entry)} className="mr-1.5 hidden rounded-lg p-1 text-subtle hover:bg-surface-2 hover:text-fg sm:block" aria-label={t("files.actions")}>
        <MoreHorizontal className="size-4" />
      </button>
    </div>
  );
}

function GridItem({ entry, onOpen, onMenu, showPath }: { entry: FileEntry; onOpen: Props["onOpen"]; onMenu: Props["onMenu"]; showPath?: boolean }) {
  const { t } = useT();
  const press = usePressMenu(() => onMenu(entry));
  return (
    <div className="group relative min-w-0">
      <button
        className="block w-full text-left"
        onClick={() => !press.wasLongPress() && onOpen(entry)}
        onContextMenu={press.onContextMenu}
        onTouchStart={press.onTouchStart}
        onTouchMove={press.onTouchMove}
        onTouchEnd={press.onTouchEnd}
      >
        <FileTile entry={entry} className="transition group-hover:brightness-[1.03] group-active:scale-[0.98]" />
        <div className="mt-2 flex items-center gap-1.5 pr-7">
          <span className="truncate text-[14px] font-semibold">{entry.name}</span>
          <Badges entry={entry} />
        </div>
        <div className="truncate pr-7 text-[12px] text-subtle">
          <Meta entry={entry} showPath={showPath} />
        </div>
      </button>
      <button
        onClick={() => onMenu(entry)}
        className="absolute right-0 bottom-1 rounded-lg p-1 text-subtle hover:bg-surface-2 hover:text-fg"
        aria-label={t("files.actions")}
      >
        <MoreHorizontal className="size-4" />
      </button>
    </div>
  );
}

function ListItem({
  entry,
  onOpen,
  onMenu,
  showPath,
  first,
}: {
  entry: FileEntry;
  onOpen: Props["onOpen"];
  onMenu: Props["onMenu"];
  showPath?: boolean;
  first: boolean;
}) {
  const { t } = useT();
  const press = usePressMenu(() => onMenu(entry));
  return (
    <div className={cn("flex items-center gap-1 pr-2 transition hover:bg-surface-2", !first && "border-t border-line")}>
      <button
        className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 text-left"
        onClick={() => !press.wasLongPress() && onOpen(entry)}
        onContextMenu={press.onContextMenu}
        onTouchStart={press.onTouchStart}
        onTouchMove={press.onTouchMove}
        onTouchEnd={press.onTouchEnd}
      >
        <FileIcon entry={entry} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[14.5px] font-semibold">{entry.name}</span>
            <Badges entry={entry} />
          </div>
          <div className="truncate text-[12.5px] text-subtle">
            <Meta entry={entry} showPath={showPath} />
          </div>
        </div>
      </button>
      <button onClick={() => onMenu(entry)} className="rounded-lg p-2 text-subtle hover:bg-surface hover:text-fg" aria-label={t("files.actions")}>
        <MoreHorizontal className="size-4" />
      </button>
    </div>
  );
}
