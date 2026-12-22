import { dateText } from "@/lib/intl";
import { useEffect, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { Check, MoreHorizontal, Share2, Star } from "lucide-react";
import { dash, MobileSortHead, TableCells, TableHead, useTableColumns, type Column, type TableColumns } from "@/components/DataTable";
import { DRAG_ENTRIES, type DragEntry, type FileEntry, type SortKey } from "@/lib/files";
import { HOLD_SLOP, liftForTouchDrag, touchDragging } from "@/lib/touchDrag";
import { formatBytes } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/components/ui";
import { FileIcon, FileTile } from "./FileThumb";

export type ViewMode = "grid" | "list";

/** Drag payload for moving items inside Intersphere (never confused with files from the desktop). */
export const DRAG_TYPE = "application/x-intersphere-paths";

export interface Selection {
  selected: Set<string>;
  /** Phones: selection mode switched on, a tap selects instead of opening. */
  active: boolean;
  toggle: (e: FileEntry, mods: { shift: boolean; meta: boolean }) => void;
  toggleAll: () => void;
  /** Select only this item (Finder-style click while the info panel is open). */
  only?: (e: FileEntry) => void;
}

interface Props {
  items: FileEntry[];
  mode: ViewMode;
  onOpen: (e: FileEntry) => void;
  onMenu: (e: FileEntry) => void;
  /** Desktop right-click: menu at the pointer. Falls back to onMenu. */
  onContextMenu?: (e: FileEntry, x: number, y: number) => void;
  /** Show the parent folder under the name (recent, favourites, search). */
  showPath?: boolean;
  selection?: Selection;
  /** Drag and drop of items onto a folder (desktop). */
  onDropInto?: (paths: string[], target: FileEntry) => void;
  sort?: { key: SortKey; dir: 1 | -1; onSort: (key: SortKey) => void };
}

/**
 * The desktop layout depends on width only: every iPad (from 744 px in portrait) gets it too,
 * with or without a mouse. Phones stay below.
 */
export function useIsDesktop() {
  const query = "(min-width: 740px)";
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatch(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return match;
}

/**
 * Long-press (touch) opens the item menu; right-click goes to onContext.
 * With `drag`, the long press lifts the item instead: moving the finger drags it (lib/touchDrag.ts),
 * lifting the finger in place still opens the menu.
 */
function usePressMenu(onMenu: (x: number, y: number) => void, onContext: (x: number, y: number) => void, drag?: { label: () => string }) {
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  const point = useRef({ x: 0, y: 0 });
  const el = useRef<HTMLElement | null>(null);
  return {
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      onContext(e.clientX, e.clientY);
    },
    onTouchStart: (e: React.TouchEvent) => {
      fired.current = false;
      const t0 = e.touches[0];
      point.current = { x: t0?.clientX ?? 0, y: t0?.clientY ?? 0 };
      el.current = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-path]");
      timer.current = window.setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(10);
        const { x, y } = point.current;
        if (drag && el.current && liftForTouchDrag(el.current, x, y, { label: drag.label, onHoldEnd: onMenu })) return;
        onMenu(x, y);
      }, 480);
    },
    onTouchMove: (e: React.TouchEvent) => {
      // A trembling finger is still a long press; only real movement (scrolling) cancels it.
      const t = e.touches[0];
      if (timer.current && (!t || Math.hypot(t.clientX - point.current.x, t.clientY - point.current.y) > HOLD_SLOP)) window.clearTimeout(timer.current);
    },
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
  const time = dateText(d, locale, { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `${locale === "de" ? "Heute" : "Today"}, ${time}`;
  if (yesterday) return `${locale === "de" ? "Gestern" : "Yesterday"}, ${time}`;
  return dateText(d, locale, { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

function parentLabel(path: string, rootLabel: string) {
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  return parts.length ? parts.join(" / ") : rootLabel;
}

// ---- Shared item behaviour ---------------------------------------------------------------

interface ItemProps {
  entry: FileEntry;
  p: Props;
  desktop: boolean;
}

/** Click, selection, context menu and drag & drop – the same for every view. */
function useItem({ entry, p, desktop }: ItemProps) {
  const sel = p.selection;
  const selected = !!sel?.selected.has(entry.path);
  const [over, setOver] = useState(false);
  // On the desktop layout (also iPad) long-press and right-click open the small menu at the finger/pointer.
  const atPoint = (x: number, y: number) => (desktop && p.onContextMenu ? p.onContextMenu(entry, x, y) : p.onMenu(entry));
  const canDrag = desktop && !!p.onDropInto;
  const press = usePressMenu(
    atPoint,
    atPoint,
    canDrag
      ? {
          label: () => {
            const n = selected && sel ? sel.selected.size : 1;
            return n > 1 ? `${entry.name} +${n - 1}` : entry.name;
          },
        }
      : undefined,
  );

  const onClick = (e: MouseEvent) => {
    if (press.wasLongPress() || touchDragging()) return;
    if (sel && (e.shiftKey || e.metaKey || e.ctrlKey || (!desktop && sel.active))) {
      e.preventDefault();
      sel.toggle(entry, { shift: e.shiftKey, meta: e.metaKey || e.ctrlKey });
      return;
    }
    p.onOpen(entry);
  };

  const dragProps = desktop && p.onDropInto
    ? {
        draggable: true,
        onDragStart: (e: DragEvent) => {
          // Dragging a selected item drags the whole selection.
          const paths = selected && sel ? [...sel.selected] : [entry.path];
          e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(paths));
          // Richer payload for the sidebar: pin folders there, or move onto a pinned folder.
          const list: DragEntry[] = p.items
            .filter((i) => paths.includes(i.path))
            .map((i) => ({ path: i.path, name: i.name, type: i.type, drive: i.drive }));
          e.dataTransfer.setData(DRAG_ENTRIES, JSON.stringify(list));
          e.dataTransfer.effectAllowed = "copyMove";
        },
        ...(entry.type === "dir"
          ? {
              onDragOver: (e: DragEvent) => {
                if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "move";
                setOver(true);
              },
              onDragLeave: () => setOver(false),
              onDrop: (e: DragEvent) => {
                const raw = e.dataTransfer.getData(DRAG_TYPE);
                setOver(false);
                if (!raw) return;
                e.preventDefault();
                e.stopPropagation();
                const paths = (JSON.parse(raw) as string[]).filter((x) => x !== entry.path);
                if (paths.length) p.onDropInto?.(paths, entry);
              },
            }
          : {}),
      }
    : {};

  return {
    selected,
    over,
    onClick,
    dragProps,
    touch: { onTouchStart: press.onTouchStart, onTouchMove: press.onTouchMove, onTouchEnd: press.onTouchEnd },
    onContextMenu: press.onContextMenu,
    toggle: (e: MouseEvent) => {
      e.stopPropagation();
      sel?.toggle(entry, { shift: e.shiftKey, meta: true });
    },
  };
}

function Checkbox({ checked, onClick, className, label }: { checked: boolean; onClick: (e: MouseEvent) => void; className?: string; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md border-2 transition",
        checked ? "border-accent bg-accent text-white" : "border-line-strong bg-surface hover:border-accent",
        className,
      )}
    >
      {checked && <Check className="size-3.5" strokeWidth={3} />}
    </button>
  );
}

// ---- Collection ---------------------------------------------------------------------------

export function FileCollection(props: Props) {
  const { items, mode } = props;
  const desktop = useIsDesktop();
  if (mode === "grid") {
    const dirs = items.filter((i) => i.type === "dir");
    const files = items.filter((i) => i.type !== "dir");
    return (
      <div className="space-y-6">
        {dirs.length > 0 && (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {dirs.map((e) => (
              <FolderCard key={e.path} entry={e} p={props} desktop={desktop} />
            ))}
          </div>
        )}
        {files.length > 0 && (
          <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {files.map((e) => (
              <GridItem key={e.path} entry={e} p={props} desktop={desktop} />
            ))}
          </div>
        )}
      </div>
    );
  }
  if (desktop) return <Table {...props} />;
  return <PhoneList {...props} />;
}

function PhoneList(props: Props) {
  const { t } = useT();
  const { items, sort } = props;
  return (
    <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
      {sort && (
        <MobileSortHead
          options={[
            { key: "name", label: t("files.sortName") },
            { key: "mtime", label: t("files.sortDate") },
            { key: "size", label: t("files.sortSize") },
          ]}
          sort={{ key: sort.key, dir: sort.dir, onSort: (k) => sort.onSort(k as SortKey) }}
        />
      )}
      {items.map((e, i) => (
        <ListItem key={e.path} entry={e} p={props} desktop={false} first={i === 0} />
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

function FolderCard({ entry, p, desktop }: ItemProps) {
  const { t, locale } = useT();
  const it = useItem({ entry, p, desktop });
  const showBox = !!p.selection && (desktop || p.selection.active);
  return (
    <div
      {...it.dragProps}
      data-path={entry.path}
      className={cn(
        "group relative flex min-w-0 items-center rounded-2xl border bg-surface shadow-card transition",
        it.selected ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-line-strong",
        it.over && "border-accent bg-accent-soft",
      )}
    >
      {showBox && (
        <Checkbox
          checked={it.selected}
          onClick={it.toggle}
          label={t("files.select")}
          className={cn("ml-3", desktop && !it.selected && !p.selection?.selected.size && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100")}
        />
      )}
      <button className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left active:scale-[0.99]" onClick={it.onClick} onContextMenu={it.onContextMenu} {...it.touch}>
        <FileIcon entry={entry} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-[14px] font-semibold">{entry.name}</span>
            <Badges entry={entry} />
          </div>
          <div className="truncate text-[12px] text-subtle">{formatBytes(entry.size, locale)}</div>
        </div>
      </button>
      <button onClick={() => p.onMenu(entry)} className="mr-1.5 hidden rounded-lg p-1 text-subtle hover:bg-surface-2 hover:text-fg sm:block" aria-label={t("files.actions")}>
        <MoreHorizontal className="size-4" />
      </button>
    </div>
  );
}

function GridItem({ entry, p, desktop }: ItemProps) {
  const { t } = useT();
  const it = useItem({ entry, p, desktop });
  const showBox = !!p.selection && (desktop || p.selection.active);
  return (
    <div {...it.dragProps} data-path={entry.path} className="group relative min-w-0">
      <button className="block w-full text-left" onClick={it.onClick} onContextMenu={it.onContextMenu} {...it.touch}>
        <FileTile
          entry={entry}
          className={cn("transition group-hover:brightness-[1.03] group-active:scale-[0.98]", it.selected && "ring-[3px] ring-accent ring-offset-2 ring-offset-bg")}
        />
        <div className="mt-2 flex items-center gap-1.5 pr-7">
          <span className="truncate text-[14px] font-semibold">{entry.name}</span>
          <Badges entry={entry} />
        </div>
        <div className="truncate pr-7 text-[12px] text-subtle">
          <Meta entry={entry} showPath={p.showPath} />
        </div>
      </button>
      {showBox && (
        <Checkbox
          checked={it.selected}
          onClick={it.toggle}
          label={t("files.select")}
          className={cn(
            "absolute top-2 left-2 shadow",
            desktop && !it.selected && !p.selection?.selected.size && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
          )}
        />
      )}
      <button onClick={() => p.onMenu(entry)} className="absolute right-0 bottom-1 rounded-lg p-1 text-subtle hover:bg-surface-2 hover:text-fg" aria-label={t("files.actions")}>
        <MoreHorizontal className="size-4" />
      </button>
    </div>
  );
}

function ListItem({ entry, p, desktop, first }: ItemProps & { first: boolean }) {
  const { t } = useT();
  const it = useItem({ entry, p, desktop });
  return (
    <div className={cn("flex items-center gap-1 pr-2 transition hover:bg-surface-2", !first && "border-t border-line", it.selected && "bg-accent-soft")}>
      {p.selection?.active && <Checkbox checked={it.selected} onClick={it.toggle} label={t("files.select")} className="ml-3" />}
      <button className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 text-left" onClick={it.onClick} onContextMenu={it.onContextMenu} {...it.touch}>
        <FileIcon entry={entry} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[14.5px] font-semibold">{entry.name}</span>
            <Badges entry={entry} />
          </div>
          <div className="truncate text-[12.5px] text-subtle">
            <Meta entry={entry} showPath={p.showPath} />
          </div>
        </div>
      </button>
      {!p.selection?.active && (
        <button onClick={() => p.onMenu(entry)} className="rounded-lg p-2 text-subtle hover:bg-surface hover:text-fg" aria-label={t("files.actions")}>
          <MoreHorizontal className="size-4" />
        </button>
      )}
    </div>
  );
}

// ---- Desktop table -----------------------------------------------------------------------

function useFileColumns(showPath?: boolean): Column<FileEntry>[] {
  const { t, locale } = useT();
  return [
    {
      id: "name",
      label: t("files.sortName"),
      width: "minmax(14rem,1fr)",
      sort: "name",
      required: true,
      render: (e) => (
        <span className="flex min-w-0 items-center gap-3">
          <FileIcon entry={e} className="size-8 rounded-lg" />
          <span className="truncate text-[14px] font-medium text-fg">{e.name}</span>
          <Badges entry={e} />
        </span>
      ),
    },
    { id: "path", label: t("table.folder"), width: "minmax(8rem,0.6fr)", defaultVisible: !!showPath, render: (e) => <span className="block truncate">{parentLabel(e.path, t("files.root"))}</span> },
    {
      id: "type",
      label: t("table.type"),
      width: "6rem",
      defaultVisible: false,
      render: (e) => (e.type === "dir" ? t("table.folderType") : (e.name.includes(".") ? e.name.split(".").pop()!.toUpperCase() : dash)),
    },
    { id: "size", label: t("files.sortSize"), width: "7rem", align: "right", sort: "size", render: (e) => (e.type === "file" || e.size > 0 ? formatBytes(e.size, locale) : dash) },
    { id: "mtime", label: t("files.sortDate"), width: "10rem", align: "right", sort: "mtime", render: (e) => relativeDate(e.mtime, locale) },
  ];
}

function Table(p: Props) {
  const { t } = useT();
  const defs = useFileColumns(p.showPath);
  const table = useTableColumns(p.showPath ? "files-flat" : "files", defs, { select: !!p.selection });
  const sel = p.selection;
  const all = !!sel && p.items.length > 0 && p.items.every((e) => sel.selected.has(e.path));
  const some = !!sel && !all && p.items.some((e) => sel.selected.has(e.path));
  return (
    <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
      <TableHead
        table={table}
        sort={p.sort && { key: p.sort.key, dir: p.sort.dir, onSort: (k) => p.sort!.onSort(k as SortKey) }}
        selectAll={
          sel && <Checkbox checked={all} onClick={(e) => (e.stopPropagation(), sel.toggleAll())} label={t("files.selectAll")} className={some ? "border-accent" : undefined} />
        }
      />
      {p.items.map((e, i) => (
        <TableRow key={e.path} entry={e} p={p} desktop first={i === 0} table={table} />
      ))}
    </div>
  );
}

function TableRow({ entry, p, first, table }: ItemProps & { first: boolean; table: TableColumns<FileEntry> }) {
  const { t } = useT();
  const it = useItem({ entry, p, desktop: true });
  return (
    <div
      {...it.dragProps}
      {...it.touch}
      onClick={it.onClick}
     
      onContextMenu={it.onContextMenu}
      data-path={entry.path}
      style={{ gridTemplateColumns: table.template }}
      className={cn(
        "group grid h-12 cursor-pointer items-center pr-1 transition select-none",
        !first && "border-t border-line",
        it.selected ? "bg-accent-soft" : "hover:bg-surface-2",
        it.over && "bg-accent-soft outline-2 -outline-offset-2 outline-accent",
      )}
    >
      <div className="flex justify-center">{p.selection && <Checkbox checked={it.selected} onClick={it.toggle} label={t("files.select")} />}</div>
      <TableCells table={table} row={entry} />
      <div className="flex justify-end">
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (p.onContextMenu) p.onContextMenu(entry, e.clientX, e.clientY);
            else p.onMenu(entry);
          }}
          className="rounded-lg p-1.5 text-subtle opacity-60 hover:bg-surface hover:text-fg group-hover:opacity-100 [@media(hover:none)]:opacity-100"
          aria-label={t("files.actions")}
        >
          <MoreHorizontal className="size-4" />
        </button>
      </div>
    </div>
  );
}
