import { longPressDragHandlers, touchDragging } from "@/lib/touchDrag";
import { useState, type DragEvent, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, Folder, HardDrive, Images, LayoutGrid, PencilLine, PinOff, Settings2 } from "lucide-react";
import { api, useConnections } from "@/lib/api";
import { useAreas } from "@/lib/areas";
import { DRAG_ENTRIES, fsBase, joinPath, parentOf, useDrives, type DragEntry, type Drive } from "@/lib/files";
import { errorMessage, useT } from "@/lib/i18n";
import { personThumb } from "@/lib/photos";
import { shortcutRoute, useShortcuts, type Shortcut } from "@/lib/sidebar";
import { ContextMenu, type SheetAction } from "@/components/files/Dialogs";
import { driveColor } from "@/pages/settings/Drives";
import { cn } from "./ui";

/** Drag type for reordering shortcuts inside the sidebar. */
const SHORTCUT_TYPE = "application/x-intersphere-shortcut";

type Drop = { kind: "insert"; index: number } | { kind: "into"; id: string } | null;

export function readEntries(e: DragEvent): DragEntry[] | null {
  const raw = e.dataTransfer.getData(DRAG_ENTRIES);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DragEntry[];
  } catch {
    return null;
  }
}

/** Moving onto a pinned folder works like dropping onto a folder in the list – same place only. */
export function useMoveInto() {
  const qc = useQueryClient();
  const { t } = useT();
  const shortcuts = useShortcuts();
  return async (entries: DragEntry[], target: string, drive?: string) => {
    const list = entries.filter(
      (e) => (e.drive ?? "") === (drive ?? "") && e.path !== target && !target.startsWith(e.path + "/") && parentOf(e.path) !== target,
    );
    for (const e of list) {
      try {
        await api(`${fsBase(drive)}/move`, { body: { from: e.path, to: joinPath(target, e.name) } });
        if (e.type === "dir") shortcuts.followMove(e.path, joinPath(target, e.name), drive);
      } catch (err) {
        alert(`${e.name}: ${(err as { code?: string }).code === "conflict" ? t("files.exists") : errorMessage(t, err)}`);
      }
    }
    void qc.invalidateQueries({ queryKey: ["files"] });
    return list.length;
  };
}

const rowClass = (active: boolean, over?: boolean) =>
  cn(
    "group relative flex h-9 items-center gap-3 rounded-xl px-3 text-[14px] font-medium transition justify-center lg:justify-start",
    active ? "bg-side-active text-side-active-fg" : "text-side-fg hover:bg-side-hover hover:text-white",
    over && "bg-side-active text-side-active-fg ring-2 ring-side-accent",
  );

function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mt-5 mb-1 flex items-center justify-between px-3">
      <span className="hidden text-[11.5px] font-bold tracking-[0.1em] text-side-fg uppercase lg:inline">{children}</span>
      <span className="mx-auto h-px w-6 bg-side-line lg:hidden" />
      {action}
    </div>
  );
}

function ShortcutIcon({ s, drives, areaColor }: { s: Shortcut; drives: Drive[]; areaColor?: string }) {
  if (s.kind === "area") return <LayoutGrid className="size-[18px] shrink-0" style={{ color: areaColor }} strokeWidth={2.1} />;
  if (s.kind === "photoFolder") return <Folder className="size-[18px] shrink-0 text-[var(--svc-immich)]" strokeWidth={2.1} />;
  if (s.kind === "album") return <Images className="size-[18px] shrink-0" strokeWidth={2.1} />;
  if (s.kind === "person")
    return (
      <span className="size-[20px] shrink-0 overflow-hidden rounded-full bg-side-hover">
        <img src={personThumb(s.target)} alt="" className="size-full object-cover" />
      </span>
    );
  const drive = s.drive ? drives.find((d) => d.id === s.drive) : undefined;
  return <Folder className="size-[18px] shrink-0" strokeWidth={2.1} style={drive ? { color: driveColor(drive.kind) } : undefined} />;
}

/**
 * Finder-like places in the sidebar: pinned shortcuts (drag folders in, drag to reorder,
 * drop files onto a pinned folder to move them there) and the external drives.
 */
export function SidebarPlaces() {
  const { t } = useT();
  const navigate = useNavigate();
  const shortcuts = useShortcuts();
  const drives = useDrives();
  const areas = useAreas();
  const moveInto = useMoveInto();
  const nc = useConnections().data?.find((c) => c.service === "nextcloud")?.connected;
  const [drop, setDrop] = useState<Drop>(null);
  const [overDrive, setOverDrive] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ s: Shortcut; x: number; y: number } | null>(null);
  const list = shortcuts.list;
  const driveList = drives.data ?? [];

  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_ENTRIES) || e.dataTransfer.types.includes(SHORTCUT_TYPE);

  /** Where in the list the pointer is: between rows (insert) or on a folder row (move into). */
  const onRowOver = (e: DragEvent<HTMLElement>, s: Shortcut, index: number) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientY - r.top) / r.height;
    const isEntries = e.dataTransfer.types.includes(DRAG_ENTRIES);
    if (isEntries && s.kind === "folder" && rel > 0.25 && rel < 0.75) {
      e.dataTransfer.dropEffect = "move";
      setDrop({ kind: "into", id: s.id });
    } else {
      e.dataTransfer.dropEffect = isEntries ? "link" : "move";
      setDrop({ kind: "insert", index: rel < 0.5 ? index : index + 1 });
    }
  };

  const onDrop = (e: DragEvent) => {
    if (!drop) return;
    e.preventDefault();
    e.stopPropagation();
    const current = drop;
    setDrop(null);
    const shortcutId = e.dataTransfer.getData(SHORTCUT_TYPE);
    if (shortcutId) {
      if (current.kind === "insert") shortcuts.move(shortcutId, current.index);
      return;
    }
    const entries = readEntries(e);
    if (!entries?.length) return;
    if (current.kind === "into") {
      const target = list.find((s) => s.id === current.id);
      if (target) void moveInto(entries, target.target, target.drive);
      return;
    }
    const folders = entries.filter((x) => x.type === "dir");
    const name = (x: DragEntry) => x.name || driveList.find((d) => d.id === x.drive)?.name || t("nav.files");
    shortcuts.add(
      folders.map((x) => ({ kind: "folder" as const, target: x.path, drive: x.drive, label: name(x) })),
      current.index,
    );
  };

  const menuActions = (s: Shortcut): SheetAction[] => [
    { key: "open", label: t("common.open"), icon: <Eye />, onClick: () => navigate(shortcutRoute(s)) },
    {
      key: "rename",
      label: t("files.rename"),
      icon: <PencilLine />,
      onClick: () => {
        const label = prompt(t("sidebar.renamePrompt"), s.label);
        if (label !== null) shortcuts.rename(s.id, label);
      },
    },
    { key: "remove", label: t("sidebar.unpin"), icon: <PinOff />, danger: true, onClick: () => shortcuts.remove(s.id) },
  ];

  const showShortcuts = list.length > 0 || shortcuts.loaded;

  return (
    <>
      {showShortcuts && (
        <div
          onDragOver={(e) => {
            if (!accepts(e)) return;
            e.preventDefault();
            // Below the last row: append.
            if (!drop || drop.kind !== "into") setDrop({ kind: "insert", index: list.length });
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null);
          }}
          onDrop={onDrop}
          className="pb-2"
        >
          <SectionTitle
            action={
              <NavLink to="/settings/sidebar" className="hidden rounded-md p-0.5 text-side-fg opacity-0 transition group-hover/side:opacity-100 hover:text-white lg:inline-flex" title={t("sidebar.manage")}>
                <Settings2 className="size-3.5" />
              </NavLink>
            }
          >
            {t("sidebar.places")}
          </SectionTitle>
          <div className="space-y-0.5">
            {list.map((s, i) => (
              <div key={s.id} className="relative">
                {drop?.kind === "insert" && drop.index === i && <InsertLine />}
                <NavLink
                  to={shortcutRoute(s)}
                  end={s.kind === "folder"}
                  title={s.label}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(SHORTCUT_TYPE, s.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => onRowOver(e, s, i)}
                  onDrop={onDrop}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ s, x: e.clientX, y: e.clientY });
                  }}
                  {...longPressDragHandlers({ label: () => s.label, onHold: (x, y) => setMenu({ s, x, y }) })}
                  onClick={(e) => touchDragging() && e.preventDefault()}
                  className={({ isActive }) => rowClass(isActive, drop?.kind === "into" && drop.id === s.id)}
                >
                  <ShortcutIcon s={s} drives={driveList} areaColor={s.kind === "area" ? areas.data?.find((a) => a.id === s.target)?.color : undefined} />
                  <span className="hidden min-w-0 flex-1 truncate lg:inline">{s.label}</span>
                  <span
                    role="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      shortcuts.remove(s.id);
                    }}
                    className="hidden rounded-md p-0.5 text-side-fg opacity-0 transition group-hover:opacity-100 hover:text-white lg:inline-flex"
                    aria-label={t("sidebar.unpin")}
                    title={t("sidebar.unpin")}
                  >
                    <PinOff className="size-3.5" />
                  </span>
                </NavLink>
              </div>
            ))}
            {drop?.kind === "insert" && drop.index === list.length && list.length > 0 && (
              <div className="relative h-0">
                <InsertLine />
              </div>
            )}
            {list.length === 0 && (
              <div
                className={cn(
                  "mx-1 hidden rounded-xl border border-dashed px-3 py-3 text-[12.5px] leading-snug text-side-fg lg:block",
                  drop ? "border-side-accent bg-side-active text-side-active-fg" : "border-white/15",
                )}
              >
                {t("sidebar.emptyHint")}
              </div>
            )}
          </div>
        </div>
      )}

      {(driveList.length > 0 || nc) && (
        <div>
          <SectionTitle
            action={
              <NavLink to="/settings/drives" className="hidden rounded-md p-0.5 text-side-fg opacity-0 transition group-hover/side:opacity-100 hover:text-white lg:inline-flex" title={t("drives.title")}>
                <Settings2 className="size-3.5" />
              </NavLink>
            }
          >
            {t("drives.title")}
          </SectionTitle>
          <div className="space-y-0.5">
            {driveList.map((d) => (
              <NavLink
                key={d.id}
                to={`/drives/${d.id}`}
                title={d.name}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(DRAG_ENTRIES)) return;
                  e.preventDefault();
                  setOverDrive(d.id);
                }}
                onDragLeave={() => setOverDrive(null)}
                onDrop={(e) => {
                  setOverDrive(null);
                  const entries = readEntries(e);
                  if (!entries) return;
                  e.preventDefault();
                  void moveInto(entries, "/", d.id);
                }}
                className={({ isActive }) => rowClass(isActive, overDrive === d.id)}
              >
                <HardDrive className="size-[18px] shrink-0" style={{ color: driveColor(d.kind) }} strokeWidth={2.1} />
                <span className="hidden min-w-0 flex-1 truncate lg:inline">{d.name}</span>
              </NavLink>
            ))}
            {driveList.length === 0 && (
              <NavLink to="/settings/drives" className={({ isActive }) => cn(rowClass(isActive), "hidden lg:flex")}>
                <HardDrive className="size-[18px] shrink-0 opacity-60" strokeWidth={2.1} />
                <span className="truncate">{t("drives.add")}</span>
              </NavLink>
            )}
          </div>
        </div>
      )}

      {menu && <ContextMenu x={menu.x} y={menu.y} actions={menuActions(menu.s)} onClose={() => setMenu(null)} />}
    </>
  );
}

function InsertLine() {
  return <div className="pointer-events-none absolute inset-x-2 -top-px z-10 h-0.5 rounded-full bg-side-accent" />;
}
