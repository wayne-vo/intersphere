import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownUp,
  CheckSquare,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  FileText,
  FileCode,
  FolderPlus,
  Presentation,
  FolderOpen,
  HardDrive,
  LayoutGrid,
  Pin,
  PinOff,
  List,
  Eye,
  EyeOff,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api, useConnections } from "@/lib/api";
import {
  folderRoute,
  parentOf,
  sortEntries,
  useAllShares,
  useDrives,
  useFavorites,
  useFileSearch,
  useFolder,
  useRecent,
  useTrash,
  type Drive,
  type Share,
  type SortKey,
  type TrashEntry,
} from "@/lib/files";
import { formatBytes, formatRelative } from "@/lib/format";
import { errorMessage, useT, type MessageKey } from "@/lib/i18n";
import { serviceColor } from "@/components/ServiceIcon";
import { Button, Card, Modal, Notice, Spinner, cn } from "@/components/ui";
import { DRAG_TYPE, FileCollection, useIsDesktop, type Selection, type ViewMode } from "@/components/files/FileCollection";
import type { SheetAction } from "@/components/files/Dialogs";
import { FileIcon } from "@/components/files/FileThumb";
import { useUploads } from "@/components/files/Uploads";
import { useFileController } from "@/components/files/useFileController";
import { Inspector, useMedia } from "@/components/files/Inspector";
import { useUploadTarget } from "@/components/files/UploadTarget";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { useShortcuts } from "@/lib/sidebar";
import { driveColor } from "@/pages/settings/Drives";

const HIDDEN_KEY = "intersphere.files.showHidden";
const isHidden = (name: string) => name.startsWith(".");
/** Inside a hidden folder counts as hidden too (e.g. /.git/config). */
const hiddenPath = (path: string) => path.split("/").some(isHidden);

type View = "all" | "recent" | "favorites" | "shared" | "trash";
const views: { key: View; label: MessageKey; icon: typeof Clock }[] = [
  { key: "all", label: "files.all", icon: FolderOpen },
  { key: "recent", label: "files.recent", icon: Clock },
  { key: "favorites", label: "files.favorites", icon: Star },
  { key: "shared", label: "files.shared", icon: Share2 },
  { key: "trash", label: "files.trash", icon: Trash2 },
];

function useStored<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (localStorage.getItem(key) as T | null) ?? initial);
  return [
    v,
    (next: T) => {
      setV(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        /* ignore */
      }
    },
  ];
}

export function FilesPage() {
  const { data: connections, isLoading } = useConnections();
  const nc = connections?.find((c) => c.service === "nextcloud");
  if (isLoading) return <Spinner />;
  if (!nc?.connected) return <ComingSoonPage service="nextcloud" />;
  return <FilesInner />;
}

/** /drives/:driveId/* – an external drive (SFTP, WebDAV, FTP, SMB) in the same file manager. */
export function DrivePage() {
  const { t } = useT();
  const params = useParams();
  const drives = useDrives();
  const ctl = useFileController();
  const drive = drives.data?.find((d) => d.id === params.driveId);
  const path = "/" + (params["*"] ?? "").split("/").filter(Boolean).map(decodeURIComponentSafe).join("/");
  if (drives.isLoading) return <Spinner />;
  if (!drive) return <Notice tone="danger">{t("drives.unknown")}</Notice>;
  return (
    <div className="space-y-5">
      <ViewChips current={null} drive={drive.id} />
      <BrowseView path={path} ctl={ctl} drive={drive} />
      {ctl.elements}
    </div>
  );
}

function FilesInner() {
  const { t } = useT();
  const params = useParams();
  const [search] = useSearchParams();
  const view = (search.get("view") as View | null) ?? "all";
  const path = "/" + (params["*"] ?? "").split("/").filter(Boolean).map(decodeURIComponentSafe).join("/");
  const ctl = useFileController();

  return (
    <div className="space-y-5">
      <ViewChips current={view} />
      {view === "all" && <BrowseView path={path} ctl={ctl} />}
      {view === "recent" && <FlatView title={t("files.recent")} kind="recent" ctl={ctl} />}
      {view === "favorites" && <FlatView title={t("files.favorites")} kind="favorites" ctl={ctl} />}
      {view === "shared" && <SharedView />}
      {view === "trash" && <TrashView />}
      {ctl.elements}
    </div>
  );
}

function decodeURIComponentSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function ViewChips({ current, drive }: { current: View | null; drive?: string }) {
  const { t } = useT();
  const drives = useDrives();
  const nc = useConnections().data?.find((c) => c.service === "nextcloud")?.connected;
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      {nc !== false && views.map(({ key, label, icon: Icon }) => (
        <Link
          key={key}
          to={key === "all" ? "/files" : `/files?view=${key}`}
          className={cn(
            "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold transition",
            current === key ? "border-transparent bg-fg text-bg" : "border-line bg-surface text-muted hover:text-fg",
          )}
        >
          <Icon className="size-4" />
          {t(label)}
        </Link>
      ))}
      {(drives.data ?? []).map((d) => (
        <Link
          key={d.id}
          to={`/drives/${d.id}`}
          className={cn(
            "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold transition",
            drive === d.id ? "border-transparent bg-fg text-bg" : "border-line bg-surface text-muted hover:text-fg",
          )}
        >
          <HardDrive className="size-4" style={{ color: drive === d.id ? undefined : driveColor(d.kind) }} />
          {d.name}
        </Link>
      ))}
    </div>
  );
}

// ---- Browse ------------------------------------------------------------------------

type Controller = ReturnType<typeof useFileController>;

function BrowseView({ path, ctl, drive }: { path: string; ctl: Controller; drive?: Drive }) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const folder = useFolder(path, true, drive?.id);
  const shortcuts = useShortcuts();
  const pinned = shortcuts.find({ kind: "folder", target: path, drive: drive?.id });
  const { upload } = useUploads();
  const desktop = useIsDesktop();
  // Separate view preference per device type: the table on the desktop, tiles on the phone.
  const [modeDesktop, setModeDesktop] = useStored<ViewMode>("intersphere.files.view.desktop", "list");
  const [modeMobile, setModeMobile] = useStored<ViewMode>("intersphere.files.view", "grid");
  const mode = desktop ? modeDesktop : modeMobile;
  const setMode = desktop ? setModeDesktop : setModeMobile;
  const [sort, setSort] = useStored<SortKey>("intersphere.files.sort", "name");
  const [dir, setDir] = useStored<"1" | "-1">("intersphere.files.dir", "1");
  const [filter, setFilter] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const location = useLocation();
  // Info panel on the right: wide screens only, can be switched off.
  const wide = useMedia("(min-width: 1280px)");
  const [panelPref, setPanelPref] = useStored<"1" | "0">("intersphere.files.inspector", "1");
  const showPanel = desktop && wide && panelPref === "1";

  useEffect(() => setFilter(""), [path]);

  // ---- Selection ----
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const anchor = useRef<string | null>(null);
  useEffect(() => {
    setSelected(new Set());
    setSelectMode(false);
    anchor.current = null;
  }, [path]);
  const clearSelection = () => {
    setSelected(new Set());
    setSelectMode(false);
  };

  const [showHidden, setShowHidden] = useStored<"1" | "0">(HIDDEN_KEY, "0");
  // Dot-files (.DS_Store, .git …) stay out of sight unless switched on.
  const visible = useMemo(() => (folder.data?.items ?? []).filter((i) => showHidden === "1" || !isHidden(i.name)), [folder.data, showHidden]);
  const items = useMemo(() => {
    const all = sortEntries(visible, sort, Number(dir) as 1 | -1);
    const f = filter.trim().toLowerCase();
    return f ? all.filter((i) => i.name.toLowerCase().includes(f)) : all;
  }, [visible, sort, dir, filter]);
  const selectedEntries = items.filter((i) => selected.has(i.path));
  // Right-click / long-press on a marked item acts on every marked item.
  const group = { entries: selectedEntries, done: clearSelection };
  const selection: Selection = {
    selected,
    active: selectMode || selected.size > 0,
    toggle: (e, { shift }) => {
      setSelected((prev) => {
        const next = new Set(prev);
        if (shift && anchor.current) {
          const a = items.findIndex((x) => x.path === anchor.current);
          const b = items.findIndex((x) => x.path === e.path);
          if (a >= 0 && b >= 0) {
            for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(items[i].path);
            return next;
          }
        }
        if (next.has(e.path)) next.delete(e.path);
        else next.add(e.path);
        anchor.current = e.path;
        return next;
      });
    },
    toggleAll: () => setSelected((prev) => (items.every((i) => prev.has(i.path)) ? new Set() : new Set(items.map((i) => i.path)))),
    only: (e) => {
      setSelected(new Set([e.path]));
      anchor.current = e.path;
    },
  };
  const dropInto = (paths: string[], target: { path: string }) => {
    const entries = (folder.data?.items ?? []).filter((i) => paths.includes(i.path));
    void ctl.moveInto(entries, target.path).then(() => setSelected(new Set()));
  };

  // ---- Keyboard (desktop) ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.closest("input, textarea, select, [contenteditable=true]") || el.closest("[role=dialog], [role=menu]"))) return;
      if (document.querySelector("[role=dialog]")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelected(new Set(items.map((i) => i.path)));
      } else if (e.key === "Escape" && selected.size) {
        clearSelection();
      } else if ((e.key === "Delete" || (e.key === "Backspace" && mod)) && selectedEntries.length) {
        e.preventDefault();
        void ctl.removeMany(selectedEntries).then((ok) => ok && setSelected(new Set()));
      } else if (e.key === "F2" && selectedEntries.length === 1) {
        e.preventDefault();
        ctl.rename(selectedEntries[0]);
      } else if (e.key === "Enter" && selectedEntries.length === 1) {
        ctl.open(selectedEntries[0], items);
      } else if (showPanel && (e.key === "ArrowDown" || e.key === "ArrowUp") && items.length && !mod) {
        // Finder-style: arrow keys walk through the list, the panel follows.
        e.preventDefault();
        const cur = anchor.current ? items.findIndex((x) => x.path === anchor.current) : -1;
        const next = cur < 0 ? (e.key === "ArrowDown" ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, cur + (e.key === "ArrowDown" ? 1 : -1)));
        const target = items[next];
        if (e.shiftKey && anchor.current) {
          setSelected((prev) => new Set(prev).add(target.path));
        } else {
          setSelected(new Set([target.path]));
        }
        anchor.current = target.path;
        document.querySelector(`[data-path="${CSS.escape(target.path)}"]`)?.scrollIntoView({ block: "nearest" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const global = useFileSearch(drive ? "" : filter.trim());
  const globalHits = (global.data ?? []).filter((g) => !items.some((i) => i.path === g.path) && (showHidden === "1" || !hiddenPath(g.path)));

  const crumbs = path.split("/").filter(Boolean);
  const rootLabel = drive ? drive.name : t("nav.files");
  const title = crumbs.length ? crumbs[crumbs.length - 1] : rootLabel;
  const fileCount = visible.filter((i) => i.type === "file").length;
  const dirCount = visible.filter((i) => i.type === "dir").length;
  const hiddenCount = (folder.data?.items.length ?? 0) - visible.length;

  const pickFiles = () => fileInput.current?.click();
  const target = useUploadTarget();

  return (
    <div
      className="relative min-h-[60vh]"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        upload(Array.from(e.dataTransfer.files), path, drive?.id);
      }}
    >
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          // Picked with the + button / "Upload": ask where it goes. Drag & drop into the folder stays direct.
          target.ask(Array.from(e.target.files ?? []), { dir: path, drive: drive?.id, label: crumbs.length ? `${rootLabel} › ${crumbs.join(" › ")}` : rootLabel });
          e.target.value = "";
        }}
      />
      {target.element}

      {/* Breadcrumbs */}
      <nav className="no-scrollbar mb-2 flex items-center gap-1 overflow-x-auto text-[13.5px] font-medium whitespace-nowrap text-subtle" aria-label="breadcrumb">
        <CrumbLink to="/" drive={drive?.id} current={crumbs.length === 0} onDropPaths={desktop ? dropInto : undefined}>
          {rootLabel}
        </CrumbLink>
        {crumbs.map((c, i) => (
          <span key={i} className="flex items-center gap-1">
            <ChevronRight className="size-3.5" />
            <CrumbLink to={"/" + crumbs.slice(0, i + 1).join("/")} drive={drive?.id} current={i === crumbs.length - 1} onDropPaths={desktop ? dropInto : undefined}>
              {c}
            </CrumbLink>
          </span>
        ))}
      </nav>

      {/* Title + toolbar */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 animate-fade-up" key={location.pathname}>
          <div className="mb-3 h-1 w-7 rounded-full" style={{ background: drive ? driveColor(drive.kind) : serviceColor.nextcloud }} />
          <div className="flex items-center gap-2">
            <h1 className="truncate font-display text-[32px] leading-tight font-extrabold tracking-tight md:text-[40px]">{title}</h1>
            <button
              onClick={() =>
                pinned ? shortcuts.remove(pinned.id) : shortcuts.add([{ kind: "folder", target: path, drive: drive?.id, label: title }])
              }
              className={cn("shrink-0 rounded-xl p-2 transition hover:bg-surface-2", pinned ? "text-accent" : "text-subtle hover:text-fg")}
              title={pinned ? t("sidebar.unpin") : t("sidebar.pin")}
              aria-label={pinned ? t("sidebar.unpin") : t("sidebar.pin")}
            >
              {pinned ? <PinOff className="size-5" /> : <Pin className="size-5" />}
            </button>
          </div>
          <p className="mt-1 text-[14px] text-muted">
            {folder.isLoading
              ? t("common.loading")
              : [
                  dirCount ? t("files.folderCount", { n: dirCount }) : null,
                  fileCount === 0 && dirCount ? null : fileCount === 1 ? t("files.fileCountOne") : t("files.fileCount", { n: fileCount }),
                  folder.data?.self ? formatBytes(folder.data.self.size, locale) : null,
                  hiddenCount > 0 && showHidden !== "1" ? t("files.hiddenCount", { n: hiddenCount }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-surface px-3 sm:w-56 sm:flex-none">
            <Search className="size-4 shrink-0 text-subtle" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t("files.filter")}
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-subtle"
            />
            {filter && (
              <button onClick={() => setFilter("")} aria-label={t("common.close")}>
                <X className="size-4 text-subtle" />
              </button>
            )}
          </label>
          {mode === "grid" && <SortButton sort={sort} dir={dir} onChange={(s, d) => (setSort(s), setDir(d))} />}
          {!desktop && (
            <button
              onClick={() => (selection.active ? clearSelection() : setSelectMode(true))}
              className={cn("rounded-xl border p-2.5", selection.active ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface text-muted hover:text-fg")}
              aria-label={t("files.select")}
            >
              <CheckSquare className="size-4" />
            </button>
          )}
          <button
            onClick={() => setShowHidden(showHidden === "1" ? "0" : "1")}
            className={cn(
              "rounded-xl border p-2.5",
              showHidden === "1" ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface text-muted hover:text-fg",
            )}
            title={showHidden === "1" ? t("files.hideHidden") : t("files.showHidden")}
            aria-label={showHidden === "1" ? t("files.hideHidden") : t("files.showHidden")}
            aria-pressed={showHidden === "1"}
          >
            {showHidden === "1" ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
          </button>
          <div className="flex rounded-xl border border-line bg-surface p-0.5">
            {(["grid", "list"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn("rounded-[10px] p-2", mode === m ? "bg-surface-2 text-fg" : "text-subtle hover:text-fg")}
                aria-label={m === "grid" ? t("files.gridView") : t("files.listView")}
              >
                {m === "grid" ? <LayoutGrid className="size-4" /> : <List className="size-4" />}
              </button>
            ))}
          </div>
          {desktop && wide && panelPref === "0" && (
            <button
              onClick={() => setPanelPref("1")}
              className="rounded-xl border border-line bg-surface p-2.5 text-muted hover:text-fg"
              title={t("inspector.show")}
              aria-label={t("inspector.show")}
            >
              <PanelRightOpen className="size-4" />
            </button>
          )}
          <div className="hidden md:block">
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setNewOpen(true)}>
              {t("files.new")}
            </Button>
          </div>
        </div>
      </div>

      {/* List and info panel side by side: the panel starts level with the table. */}
      <div className="flex items-start gap-6">
      <div className="min-w-0 flex-1">
      {folder.isError ? (
        <Notice tone="danger">{errorMessage(t, folder.error)}</Notice>
      ) : folder.isLoading ? (
        <Skeleton mode={mode} />
      ) : items.length === 0 && !filter ? (
        <EmptyFolder onUpload={pickFiles} onFolder={() => ctl.newFolder(path, drive?.id)} />
      ) : (
        <>
          {desktop && !showPanel && selected.size > 0 && (
            <SelectionBar count={selected.size} actions={ctl.bulkActions(selectedEntries, clearSelection)} onClear={clearSelection} onAll={selection.toggleAll} desktop />
          )}
          <FileCollection
            items={items}
            mode={mode}
            onOpen={(e) => ctl.open(e, items)}
            onMenu={(e) => ctl.showMenu(e, group)}
            onContextMenu={(e, x, y) => ctl.showContextMenu(e, x, y, group)}
            selection={selection}
            onDropInto={dropInto}
            sort={{
              key: sort,
              dir: Number(dir) as 1 | -1,
              onSort: (k) => (k === sort ? setDir(dir === "1" ? "-1" : "1") : (setSort(k), setDir(k === "name" ? "1" : "-1"))),
            }}
          />
        </>
      )}
      {/* Room below the list so the bar never covers the last items. */}
      {!desktop && selection.active && <div className="h-40" aria-hidden />}
      {!desktop && selection.active && (
        <SelectionBar count={selected.size} actions={ctl.bulkActions(selectedEntries, clearSelection)} onClear={clearSelection} onAll={selection.toggleAll} />
      )}

      {!drive && filter.trim().length >= 2 && (
        <div className="mt-8">
          <h2 className="mb-3 px-1 text-[13px] font-bold tracking-[0.08em] text-subtle uppercase">{t("files.everywhere")}</h2>
          {global.isLoading ? (
            <Spinner />
          ) : globalHits.length ? (
            <FileCollection
              items={globalHits}
              mode="list"
              showPath
              onOpen={(e) => (e.type === "dir" ? navigate(folderRoute(e.path)) : ctl.open(e, globalHits))}
              onMenu={ctl.showMenu}
            />
          ) : (
            <p className="px-1 text-[14px] text-subtle">{t("files.noResults")}</p>
          )}
        </div>
      )}

      </div>
      {showPanel && (
        <Inspector
          folderName={title}
          folderPath={path}
          folderSize={folder.data?.self?.size}
          items={visible}
          selected={selectedEntries}
          onClose={() => setPanelPref("0")}
          onSelect={(e) => selection.only?.(e)}
          onOpen={(e) => ctl.open(e, items)}
          menuActions={ctl.menuActions}
          bulkActions={(entries) => ctl.bulkActions(entries, clearSelection)}
          onUpload={pickFiles}
          onNewFolder={() => ctl.newFolder(path, drive?.id)}
          drive={drive?.id}
        />
      )}
      </div>

      {/* Mobile FAB */}
      <button
        hidden={selection.active}
        onClick={() => setNewOpen(true)}
        className="fixed right-5 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-20 flex size-14 items-center justify-center rounded-full bg-accent-gradient text-white shadow-[0_14px_30px_-10px_var(--accent)] active:scale-95 md:hidden"
        aria-label={t("files.new")}
      >
        <Plus className="size-7" />
      </button>

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-accent/15 backdrop-blur-[2px]">
          <div className="rounded-3xl border-2 border-dashed border-accent bg-surface px-8 py-6 text-center shadow-float">
            <Upload className="mx-auto mb-2 size-8 text-accent" />
            <div className="font-display text-lg font-bold">{t("files.dropHere", { folder: title })}</div>
          </div>
        </div>
      )}

      <Modal open={newOpen} onClose={() => setNewOpen(false)} title={t("files.new")}>
        <div className="grid grid-cols-2 gap-3">
          <NewTile icon={<Upload className="size-6" />} label={t("files.upload")} onClick={() => (setNewOpen(false), pickFiles())} />
          <NewTile icon={<FolderPlus className="size-6" />} label={t("files.newFolder")} onClick={() => (setNewOpen(false), ctl.newFolder(path, drive?.id))} />
          <NewTile icon={<FileCode className="size-6 text-[#8b5cf6]" />} label={t("files.newText")} onClick={() => (setNewOpen(false), ctl.newTextFile(path, drive?.id))} />
          {ctl.officeEnabled && !drive && (
            <>
              <NewTile icon={<FileText className="size-6 text-[#3b82f6]" />} label={t("office.new.docx")} onClick={() => (setNewOpen(false), ctl.newDocument(path, "docx"))} />
              <NewTile icon={<FileSpreadsheet className="size-6 text-[#16a34a]" />} label={t("office.new.xlsx")} onClick={() => (setNewOpen(false), ctl.newDocument(path, "xlsx"))} />
              <NewTile icon={<Presentation className="size-6 text-[#f97316]" />} label={t("office.new.pptx")} onClick={() => (setNewOpen(false), ctl.newDocument(path, "pptx"))} />
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}

/** Breadcrumb that also accepts dragged items (desktop). */
function CrumbLink({
  to,
  drive,
  current,
  onDropPaths,
  children,
}: {
  to: string;
  drive?: string;
  current?: boolean;
  onDropPaths?: (paths: string[], target: { path: string }) => void;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  return (
    <Link
      to={folderRoute(to, drive)}
      className={cn("rounded-md px-1 hover:text-fg", current && "text-fg", over && "bg-accent-soft text-accent")}
      onDragOver={(e) => {
        if (!onDropPaths || current || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const raw = e.dataTransfer.getData(DRAG_TYPE);
        if (!raw || !onDropPaths) return;
        e.preventDefault();
        onDropPaths(JSON.parse(raw) as string[], { path: to });
      }}
    >
      {children}
    </Link>
  );
}

/** Actions for everything selected: a toolbar on the desktop, a bar above the tab bar on phones. */
function SelectionBar({
  count,
  actions,
  onClear,
  onAll,
  desktop,
}: {
  count: number;
  actions: SheetAction[];
  onClear: () => void;
  onAll: () => void;
  desktop?: boolean;
}) {
  const { t } = useT();
  const visible = actions.filter((a) => !a.hidden);
  if (desktop) {
    return (
      <div className="sticky top-2 z-20 mb-3 flex flex-wrap items-center gap-1 rounded-2xl border border-accent/40 bg-surface/95 p-1.5 shadow-float backdrop-blur animate-fade-up">
        <button onClick={onClear} className="rounded-xl p-2 text-muted hover:bg-surface-2 hover:text-fg" aria-label={t("common.close")}>
          <X className="size-4" />
        </button>
        <span className="mr-2 text-[14px] font-semibold">{t("files.selectedCount", { n: count })}</span>
        {visible.map((a) => (
          <button
            key={a.key}
            onClick={a.onClick}
            className={cn(
              "flex h-9 items-center gap-1.5 rounded-xl px-3 text-[13.5px] font-medium transition hover:bg-surface-2 [&>svg]:size-4",
              a.danger ? "ml-auto text-danger hover:bg-danger-soft" : "text-fg",
            )}
          >
            {a.icon}
            {a.label}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-30 mx-auto max-w-lg rounded-3xl border border-line glass p-2 shadow-float animate-fade-up">
      <div className="flex items-center justify-between px-2 pb-1.5 text-[13px]">
        <button onClick={onAll} className="font-semibold text-accent">
          {t("files.selectAll")}
        </button>
        <span className="font-semibold">{t("files.selectedCount", { n: count })}</span>
        <button onClick={onClear} className="font-semibold text-accent">
          {t("common.done")}
        </button>
      </div>
      <div className="grid grid-cols-4 gap-1 sm:flex sm:justify-center">
        {visible.map((a) => (
          <button
            key={a.key}
            disabled={count === 0}
            onClick={a.onClick}
            className={cn(
              "flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 py-2 sm:min-w-[4.4rem] sm:shrink-0 sm:px-2 text-[11.5px] font-medium disabled:opacity-40 [&>svg]:size-5",
              a.danger ? "text-danger" : "text-fg",
            )}
          >
            {a.icon}
            <span className="line-clamp-2 text-center leading-tight sm:whitespace-nowrap">{a.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function NewTile({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-surface-2 px-3 py-5 text-[14px] font-semibold hover:border-line-strong">
      <span className="text-accent">{icon}</span>
      {label}
    </button>
  );
}

function SortButton({ sort, dir, onChange }: { sort: SortKey; dir: "1" | "-1"; onChange: (s: SortKey, d: "1" | "-1") => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const options: { key: SortKey; label: MessageKey }[] = [
    { key: "name", label: "files.sortName" },
    { key: "mtime", label: "files.sortDate" },
    { key: "size", label: "files.sortSize" },
  ];
  return (
    <>
      <button onClick={() => setOpen(true)} className="rounded-xl border border-line bg-surface p-2.5 text-muted hover:text-fg" aria-label={t("files.sort")}>
        <ArrowDownUp className="size-4" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("files.sort")}>
        <div className="overflow-hidden rounded-2xl border border-line">
          {options.map((o, i) => (
            <button
              key={o.key}
              onClick={() => {
                onChange(o.key, sort === o.key ? (dir === "1" ? "-1" : "1") : o.key === "name" ? "1" : "-1");
                setOpen(false);
              }}
              className={cn("flex h-12 w-full items-center justify-between px-4 text-[15px] font-medium hover:bg-surface-2", i > 0 && "border-t border-line")}
            >
              {t(o.label)}
              {sort === o.key && <span className="text-[13px] text-accent">{dir === "1" ? "↑" : "↓"}</span>}
            </button>
          ))}
        </div>
      </Modal>
    </>
  );
}

function Skeleton({ mode }: { mode: ViewMode }) {
  return mode === "grid" ? (
    <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i}>
          <div className="aspect-[4/3] animate-pulse rounded-2xl bg-surface-2" />
          <div className="mt-2 h-4 w-3/4 animate-pulse rounded bg-surface-2" />
        </div>
      ))}
    </div>
  ) : (
    <div className="space-y-2">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-14 animate-pulse rounded-2xl bg-surface-2" />
      ))}
    </div>
  );
}

function EmptyFolder({ onUpload, onFolder }: { onUpload: () => void; onFolder: () => void }) {
  const { t } = useT();
  return (
    <Card className="flex flex-col items-center px-6 py-14 text-center">
      <FolderOpen className="mb-3 size-10 text-subtle" />
      <p className="font-display text-lg font-bold">{t("files.empty")}</p>
      <p className="mt-1 text-[14px] text-muted">{t("files.emptyHint")}</p>
      <div className="mt-5 flex gap-2">
        <Button variant="primary" icon={<Upload className="size-4" />} onClick={onUpload}>
          {t("files.upload")}
        </Button>
        <Button icon={<FolderPlus className="size-4" />} onClick={onFolder}>
          {t("files.newFolder")}
        </Button>
      </div>
    </Card>
  );
}

// ---- Recent / favourites ------------------------------------------------------------

function FlatView({ title, kind, ctl }: { title: string; kind: "recent" | "favorites"; ctl: Controller }) {
  const { t } = useT();
  const recent = useRecent(kind === "recent");
  const favs = useFavorites(kind === "favorites");
  const q = kind === "recent" ? recent : favs;
  const [showHidden] = useStored<"1" | "0">(HIDDEN_KEY, "0");
  const items = (q.data ?? []).filter((i) => showHidden === "1" || !hiddenPath(i.path));
  return (
    <div>
      <Header title={title} />
      {q.isError ? (
        <Notice tone="danger">{errorMessage(t, q.error)}</Notice>
      ) : q.isLoading ? (
        <Skeleton mode="list" />
      ) : items.length === 0 ? (
        <EmptyNote text={kind === "recent" ? t("files.noRecent") : t("files.noFavorites")} />
      ) : (
        <FileCollection items={items} mode="list" showPath onOpen={(e) => ctl.open(e, items)} onMenu={ctl.showMenu} />
      )}
    </div>
  );
}

function Header({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex items-end justify-between gap-3">
      <div className="animate-fade-up">
        <div className="mb-3 h-1 w-7 rounded-full" style={{ background: serviceColor.nextcloud }} />
        <h1 className="font-display text-[32px] leading-tight font-extrabold tracking-tight md:text-[40px]">{title}</h1>
      </div>
      {action}
    </div>
  );
}

function EmptyNote({ text }: { text: string }) {
  return <Card className="px-6 py-12 text-center text-[14.5px] text-muted">{text}</Card>;
}

// ---- Shared ---------------------------------------------------------------------------

function SharedView() {
  const { t, locale } = useT();
  const q = useAllShares();
  const navigate = useNavigate();
  const byMe = dedupe(q.data?.byMe ?? []);
  const withMe = dedupe(q.data?.withMe ?? []);

  const row = (s: Share, i: number) => (
    <button
      key={s.id}
      onClick={() => navigate(folderRoute(s.itemType === "folder" ? s.path : parentOf(s.path)))}
      className={cn("flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-2", i > 0 && "border-t border-line")}
    >
      <FileIcon entry={{ type: s.itemType === "folder" ? "dir" : "file", mime: "", name: s.path, fileId: null, etag: "", hasPreview: false }} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14.5px] font-semibold">{s.path.split("/").pop()}</div>
        <div className="truncate text-[12.5px] text-subtle">
          {s.shareType === 3 ? t("files.publicLink") : (s.shareWithName ?? s.shareWith)} · {formatRelative(s.createdAt, locale)}
        </div>
      </div>
      <ChevronRight className="size-4 text-subtle" />
    </button>
  );

  return (
    <div className="space-y-8">
      <Header title={t("files.shared")} />
      {q.isLoading ? (
        <Skeleton mode="list" />
      ) : q.isError ? (
        <Notice tone="danger">{errorMessage(t, q.error)}</Notice>
      ) : (
        <>
          <section>
            <h2 className="mb-3 px-1 text-[13px] font-bold tracking-[0.08em] text-subtle uppercase">{t("files.sharedByMe")}</h2>
            {byMe.length ? (
              <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">{byMe.map(row)}</div>
            ) : (
              <EmptyNote text={t("files.noShares")} />
            )}
          </section>
          {withMe.length > 0 && (
            <section>
              <h2 className="mb-3 px-1 text-[13px] font-bold tracking-[0.08em] text-subtle uppercase">{t("files.sharedWithMe")}</h2>
              <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">{withMe.map(row)}</div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function dedupe(shares: Share[]) {
  const seen = new Set<string>();
  return shares.filter((s) => (seen.has(s.path) ? false : (seen.add(s.path), true)));
}

// ---- Trash ----------------------------------------------------------------------------

function TrashView() {
  const { t, locale } = useT();
  const q = useTrash();
  const qc = useQueryClient();
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["files"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const restore = useMutation({ mutationFn: (id: string) => api("/files/trash/restore", { body: { ids: [id] } }), onSuccess: done });
  const del = useMutation({ mutationFn: (id: string) => api("/files/trash/delete", { body: { ids: [id] } }), onSuccess: done });
  const empty = useMutation({ mutationFn: () => api("/files/trash/empty", { method: "POST" }), onSuccess: () => (done(), setConfirmEmpty(false)) });
  const items = q.data ?? [];

  return (
    <div>
      <Header
        title={t("files.trash")}
        action={
          items.length > 0 && (
            <Button variant="danger" size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirmEmpty(true)}>
              {t("files.emptyTrash")}
            </Button>
          )
        }
      />
      {q.isLoading ? (
        <Skeleton mode="list" />
      ) : q.isError ? (
        <Notice tone="danger">{errorMessage(t, q.error)}</Notice>
      ) : items.length === 0 ? (
        <EmptyNote text={t("files.trashEmpty")} />
      ) : (
        <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
          {items.map((e: TrashEntry, i) => (
            <div key={e.id} className={cn("flex items-center gap-3 px-3 py-2.5", i > 0 && "border-t border-line")}>
              <FileIcon entry={{ ...e, etag: "", hasPreview: false }} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14.5px] font-semibold">{e.name}</div>
                <div className="truncate text-[12.5px] text-subtle">
                  {parentOf(e.originalPath) === "/" ? t("files.root") : parentOf(e.originalPath)} · {formatRelative(e.deletedAt, locale)}
                </div>
              </div>
              <Button size="sm" icon={<RotateCcw className="size-3.5" />} loading={restore.isPending && restore.variables === e.id} onClick={() => restore.mutate(e.id)}>
                <span className="hidden sm:inline">{t("files.restore")}</span>
              </Button>
              <button
                className="rounded-lg p-2 text-subtle hover:bg-surface-2 hover:text-danger"
                aria-label={t("files.deleteForever")}
                onClick={() => confirm(t("files.deleteForeverConfirm", { name: e.name })) && del.mutate(e.id)}
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      <Modal open={confirmEmpty} onClose={() => setConfirmEmpty(false)} title={t("files.emptyTrash")}>
        <p className="mb-5 text-[14.5px] text-muted">{t("files.emptyTrashConfirm")}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmEmpty(false)}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={empty.isPending} onClick={() => empty.mutate()}>
            {t("files.emptyTrash")}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
