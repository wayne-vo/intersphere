import { useEffect, useState, type DragEvent } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { FileText, FolderClosed, Home, Image, LogOut, MoreHorizontal, Settings, WifiOff } from "lucide-react";
import { api, useConnections, useMe } from "@/lib/api";
import { clearPhotoCache, prefetchPhotos } from "@/lib/photos";
import { useT, type MessageKey } from "@/lib/i18n";
import { cn } from "./ui";
import { ErrorBoundary } from "./ErrorBoundary";
import { DownloadStatus } from "./DownloadStatus";
import { readEntries, SidebarPlaces, useMoveInto } from "./SidebarPlaces";
import { DRAG_ENTRIES } from "@/lib/files";

const mainNav: { to: string; key: MessageKey; icon: typeof Home; end?: boolean }[] = [
  { to: "/", key: "nav.today", icon: Home, end: true },
  { to: "/files", key: "nav.files", icon: FolderClosed },
  { to: "/documents", key: "nav.documents", icon: FileText },
  { to: "/photos", key: "nav.photos", icon: Image },
];

export function Logo({ className }: { className?: string }) {
  return <img src="/icons/favicon.svg" alt="" className={cn("size-8 rounded-[10px]", className)} />;
}

/** Profile picture, or initials on the accent gradient. */
export function Avatar({ name, userId, version, className }: { name: string; userId?: string; version?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  if (userId && version && !failed) {
    return (
      <img
        src={avatarUrl(userId, version)}
        alt=""
        onError={() => setFailed(true)}
        className={cn("inline-block size-9 shrink-0 rounded-full bg-surface-2 object-cover", className)}
      />
    );
  }
  return (
    <span className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-gradient text-[13px] font-bold text-white", className)}>
      {initials || "?"}
    </span>
  );
}

export const avatarUrl = (userId: string, version: number) => `/api/avatars/${encodeURIComponent(userId)}?v=${version}`;

/** The signed-in user's picture. */
export function MyAvatar({ className }: { className?: string }) {
  const { user } = useMe();
  return <Avatar name={user.displayName} userId={user.id} version={user.avatar} className={className} />;
}

export function useLogout() {
  const qc = useQueryClient();
  return async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    clearPhotoCache();
    // Cached lists and thumbnails belong to this account.
    navigator.serviceWorker?.controller?.postMessage("clear");
    qc.clear();
    await qc.invalidateQueries({ queryKey: ["status"] });
  };
}

function Sidebar({ warmPhotos }: { warmPhotos?: () => void }) {
  const { t } = useT();
  const { user } = useMe();
  const logout = useLogout();
  const moveInto = useMoveInto();
  const [over, setOver] = useState(false);
  // "Dateien" accepts dragged Nextcloud items: moves them to the top folder.
  const filesDrop = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_ENTRIES)) return;
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      setOver(false);
      const entries = readEntries(e);
      if (!entries) return;
      e.preventDefault();
      void moveInto(entries, "/");
    },
  };
  // Above #status-strip (z 45): otherwise a light band would cut across the top of the dark bar on the iPad.
  return (
    <aside className="group/side fixed inset-y-0 left-0 z-[46] hidden w-[76px] flex-col border-r border-side-line bg-side pt-top text-white md:flex lg:w-[248px]">
      <div className="mt-2 flex h-16 shrink-0 items-center justify-center gap-2.5 lg:justify-start lg:px-5">
        <img src="/icons/logo-sidebar.svg" alt="" className="size-8 shrink-0" />
        <span className="hidden font-display text-[17px] font-extrabold tracking-tight lg:inline">Intersphere</span>
      </div>
      <nav className="no-scrollbar mt-2 flex-1 overflow-y-auto px-3 pb-3">
        <div className="space-y-1">
        {mainNav.map(({ to, key, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            title={t(key)}
            {...(to === "/files" ? filesDrop : {})}
            {...(to === "/photos" ? { onPointerEnter: warmPhotos, onPointerDown: warmPhotos } : {})}
            className={({ isActive }) =>
              cn(
                "group flex h-11 items-center gap-3 rounded-xl px-3 text-[14.5px] font-semibold transition justify-center lg:justify-start",
                isActive ? "bg-side-active text-side-active-fg" : "text-side-fg hover:bg-side-hover hover:text-white",
                to === "/files" && over && "bg-side-active text-side-active-fg ring-2 ring-side-accent",
              )
            }
          >
            <Icon className="size-[20px] shrink-0" strokeWidth={2.1} />
            <span className="hidden lg:inline">{t(key)}</span>
          </NavLink>
        ))}
        </div>
        <SidebarPlaces />
      </nav>
      <div className="space-y-1 border-t border-side-line px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <NavLink
          to="/settings"
          title={t("nav.settings")}
          className={({ isActive }) =>
            cn(
              "flex h-11 items-center gap-3 rounded-xl px-3 text-[14.5px] font-semibold transition justify-center lg:justify-start",
              isActive ? "bg-side-active text-side-active-fg" : "text-side-fg hover:bg-side-hover hover:text-white",
            )
          }
        >
          <Settings className="size-[20px] shrink-0" strokeWidth={2.1} />
          <span className="hidden lg:inline">{t("nav.settings")}</span>
        </NavLink>
        <div className="flex items-center gap-3 rounded-xl px-1.5 py-1.5 justify-center lg:justify-start lg:px-2">
          <NavLink to="/settings/profile" title={t("settings.profile")} className="shrink-0 rounded-full ring-2 ring-white/10">
            <MyAvatar />
          </NavLink>
          <div className="hidden min-w-0 flex-1 lg:block">
            <div className="truncate text-[13.5px] font-semibold">{user.displayName}</div>
            <div className="truncate text-[12px] text-side-fg">@{user.username}</div>
          </div>
          <button
            onClick={logout}
            title={t("nav.logout")}
            className="hidden rounded-lg p-2 text-side-fg hover:bg-side-hover hover:text-white lg:inline-flex"
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}

function TabBar({ warmPhotos }: { warmPhotos?: () => void }) {
  const { t } = useT();
  const items = [...mainNav, { to: "/settings", key: "nav.more" as MessageKey, icon: MoreHorizontal, end: false }];
  return (
    <nav id="tabbar" className="fixed inset-x-0 bottom-0 z-30 border-t border-line glass pb-[max(0.35rem,env(safe-area-inset-bottom))] md:hidden">
      {/* Docked to the bottom edge like a native iOS tab bar. */}
      <div className="mx-auto flex max-w-lg items-stretch justify-between px-2 pt-1.5">
        {items.map(({ to, key, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onPointerDown={to === "/photos" ? warmPhotos : undefined}
            className={({ isActive }) =>
              cn(
                "flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-[10.5px] font-semibold transition",
                isActive ? "text-accent" : "text-subtle active:text-fg",
              )
            }
          >
            <Icon className="size-[24px]" strokeWidth={2} />
            {t(key)}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

/** Loads the photo timeline in the background so the Photos tab opens without waiting. */
function usePhotoWarmup() {
  const qc = useQueryClient();
  const { user } = useMe();
  const connections = useConnections();
  const immich = !!connections.data?.find((c) => c.service === "immich" && c.connected);
  useEffect(() => {
    if (!immich) return;
    const run = () => void prefetchPhotos(qc, user.id);
    // Safari has no requestIdleCallback.
    const idle = "requestIdleCallback" in window;
    const h = idle ? window.requestIdleCallback(run, { timeout: 2500 }) : window.setTimeout(run, 1200);
    return () => (idle ? window.cancelIdleCallback(h) : window.clearTimeout(h));
  }, [immich, qc, user.id]);
  /** For the Photos link: start loading on touch/hover, before the click lands. */
  return immich ? () => void prefetchPhotos(qc, user.id) : undefined;
}

/** Small note while the device has no connection (lists then come from the offline cache). */
function OfflineBanner() {
  const { t } = useT();
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && !navigator.onLine);
  useEffect(() => {
    const on = () => setOffline(!navigator.onLine);
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);
  if (!offline) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.5rem)] z-50 flex justify-center px-4">
      <div className="flex items-center gap-2 rounded-full border border-line glass px-3.5 py-1.5 text-[13px] font-semibold shadow-float animate-fade-up">
        <WifiOff className="size-4 text-warning" />
        {t("offline.banner")}
      </div>
    </div>
  );
}

export function Shell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const warmPhotos = usePhotoWarmup();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        navigate("/search");
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [navigate]);
  return (
    <div className="min-h-dvh">
      <Sidebar warmPhotos={warmPhotos} />
      <main className="pt-safe md:pl-[76px] lg:pl-[248px]">
        <div
          key={pathname.split("/")[1]}
          // File manager, tables and photos use the full width of big screens; reading pages stay narrower.
          className={cn(
            "mx-auto w-full px-4 pt-6 pb-32 sm:px-6 md:px-8 md:pt-10 md:pb-12",
            /^\/(files|drives|documents|areas|inbox|photos)(\/|$)/.test(pathname) ? "max-w-[1920px] xl:px-10" : "max-w-7xl",
          )}
        >
          {/* Keyed by path: navigating elsewhere clears an error. */}
          <ErrorBoundary key={pathname}>
            <Outlet />
          </ErrorBoundary>
        </div>
      </main>
      <TabBar warmPhotos={warmPhotos} />
      <DownloadStatus />
      <OfflineBanner />
    </div>
  );
}
