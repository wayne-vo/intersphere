import { useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { CheckCircle2, ChevronLeft, Clapperboard, Clock, Folder, Heart, Images, Map as MapIcon, PanelRightOpen, Sparkles, UserRound, X } from "lucide-react";
import { useT, type MessageKey } from "@/lib/i18n";
import { cn } from "@/components/ui";
import { serviceColor } from "@/components/ServiceIcon";
import { usePhotoSelection } from "./Selection";

/**
 * Photos, one design for every view (timeline in both orders, albums, folders, people, favourites,
 * and the album/folder/person pages) and every screen size:
 * - a bar on top: title (in the timeline: the month you are looking at), actions as round icons;
 *   from `md` the title is large with the service stripe like other pages, search is a field;
 * - the photos fill the rest of the screen in their own scroll frame (the app's glow stays visible
 *   around it – nothing here paints a background of its own);
 * - a solid dock floats at the bottom of the frame to switch between the sections, also from
 *   sub-pages (icons on phones; labels as soon as the frame is wide enough, with icons when there is room for both).
 * No translucent gradients or blur over pictures.
 */

export type PhotoSection = "timeline" | "albums" | "folders" | "people" | "reviews" | "map" | "favorites";
export const SECTIONS: { key: PhotoSection; label: MessageKey; icon: typeof Clock }[] = [
  { key: "timeline", label: "photos.timeline", icon: Clock },
  { key: "albums", label: "photos.albums", icon: Images },
  { key: "folders", label: "photos.folders", icon: Folder },
  { key: "people", label: "photos.people", icon: UserRound },
  { key: "reviews", label: "reviews.title", icon: Clapperboard },
  { key: "map", label: "photos.map", icon: MapIcon },
  { key: "favorites", label: "photos.favorites", icon: Heart },
];
export const sectionHref = (s: PhotoSection) => (s === "timeline" ? "/photos" : `/photos?tab=${s}`);

// ---- live title (the month at the top of the timeline) ----------------------------------------

let liveMonth: string | null = null;
const subs = new Set<() => void>();
export function setLiveMonth(bucket: string | null) {
  if (bucket === liveMonth) return;
  liveMonth = bucket;
  subs.forEach((f) => f());
}
export function useLiveMonth() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => liveMonth,
    () => null,
  );
}

// ---- pieces -------------------------------------------------------------------------------------

/** Round icon button of the top bar. */
export function BarButton({ label, onClick, children, active }: { label: string; onClick: () => void; children: ReactNode; active?: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-full border transition [&>svg]:size-[18px]",
        active ? "border-transparent bg-accent text-white" : "border-line bg-surface text-muted hover:text-fg active:text-fg",
      )}
    >
      {children}
    </button>
  );
}

/** PinButton dressed as one of the bar's round buttons. */
export const ROUND_PIN = "flex size-9 items-center justify-center rounded-full border border-line bg-surface p-0 hover:bg-surface [&>svg]:size-[18px]";

/** "Auswählen" as an icon; while selecting a "Fertig" pill. */
export function BarSelectButton() {
  const { t } = useT();
  const sel = usePhotoSelection();
  if (!sel) return null;
  if (sel.active)
    return (
      <button onClick={() => sel.clear()} className="h-9 shrink-0 rounded-full bg-accent px-4 text-[14px] font-semibold text-white">
        {t("common.done")}
      </button>
    );
  return (
    <BarButton label={t("files.select")} onClick={() => sel.start()}>
      <CheckCircle2 />
    </BarButton>
  );
}

/** Brings the hidden info panel back (iPad/desktop). */
export function BarPanelButton() {
  const { t } = useT();
  const sel = usePhotoSelection();
  if (!sel?.panel.available || sel.panel.shown) return null;
  return (
    <BarButton label={t("inspector.show")} onClick={() => sel.panel.setOpen(true)}>
      <PanelRightOpen />
    </BarButton>
  );
}

/** Photo search as a round field (a full row on phones, part of the bar on bigger screens). */
export function PhotoSearchField({ value, onChange, autoFocus, className }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; className?: string }) {
  const { t } = useT();
  return (
    <label className={cn("flex h-11 min-w-0 items-center gap-2 rounded-full border border-line bg-surface px-4 md:h-9 md:px-3.5", className)}>
      <Sparkles className="size-[18px] shrink-0 text-[var(--svc-immich)] md:size-4" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoFocus={autoFocus}
        placeholder={t("photos.search")}
        className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-subtle md:text-[14px]"
        enterKeyHint="search"
      />
      {value && (
        <button onClick={() => onChange("")} aria-label={t("common.close")}>
          <X className="size-4 text-subtle" />
        </button>
      )}
    </label>
  );
}

/**
 * The bar on top. `back` adds a back button (sub-pages), `below` an optional second row
 * (the timeline's Jahre/Monate/Tage/Alle).
 */
export function PhotoTopBar({
  title,
  subtitle,
  back,
  actions,
  below,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  back?: { label: string; onClick: () => void };
  actions?: ReactNode;
  below?: ReactNode;
}) {
  return (
    <div className="mb-2 px-4 animate-fade-up sm:px-0 md:mb-4">
      {back && (
        <button onClick={back.onClick} className="-ml-1 mb-1 hidden items-center gap-0.5 text-[15px] font-semibold text-accent md:flex">
          <ChevronLeft className="size-5 shrink-0" />
          <span className="truncate">{back.label}</span>
        </button>
      )}
      <div className="flex min-h-11 items-center gap-2 md:items-end md:gap-3">
        {back && (
          <button onClick={back.onClick} aria-label={back.label} className="-ml-2 flex size-9 shrink-0 items-center justify-center rounded-full text-accent md:hidden">
            <ChevronLeft className="size-6" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          {!back && <div className="mb-3 hidden h-1 w-7 rounded-full md:block" style={{ background: serviceColor.immich }} />}
          <h1 className="truncate font-display text-[23px] leading-tight font-extrabold tracking-tight md:text-[34px] lg:text-[38px]">{title}</h1>
          {subtitle && <div className="truncate text-[12.5px] leading-tight font-medium text-subtle md:mt-0.5 md:text-[14px]">{subtitle}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </div>
      {below && <div className="mt-2 md:mt-3">{below}</div>}
    </div>
  );
}

/** Small text tabs (Jahre · Monate · Tage · Alle) – one line, no box. */
export function TextTabs<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-8 rounded-full px-3 text-[13.5px] font-semibold transition",
            o.value === value ? "bg-fg text-bg" : "text-muted hover:text-fg active:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Section switch floating above the tab bar (`current` is left out on pages outside the sections, e.g. the trash). Hidden while photos are being selected (that bar sits there). */
export function PhotoDock({ current }: { current?: PhotoSection }) {
  const { t } = useT();
  const navigate = useNavigate();
  const sel = usePhotoSelection();
  if (sel?.active) return null;
  return (
    <nav className="flex max-w-full min-w-0 items-center gap-0.5 rounded-full border border-line bg-surface p-1 shadow-float">
      {SECTIONS.map(({ key, label, icon: Icon }) => {
        const on = key === current;
        return (
          <button
            key={key}
            onClick={() => navigate(sectionHref(key), { replace: !on && location.pathname === "/photos" })}
            aria-label={t(label)}
            aria-current={on ? "page" : undefined}
            className={cn(
              "flex h-10 items-center justify-center gap-1.5 rounded-full transition",
              on ? "bg-fg px-3.5 text-bg" : "w-9 text-muted hover:text-fg active:text-fg min-[400px]:w-10 @min-[570px]:w-auto @min-[570px]:px-2 @min-[790px]:px-3.5",
            )}
          >
            <Icon className={cn("size-[19px] shrink-0", !on && "@min-[570px]:hidden @min-[790px]:block")} strokeWidth={2.1} />
            <span className={cn("text-[13.5px] font-semibold whitespace-nowrap", !on && "hidden @min-[570px]:inline")}>{t(label)}</span>
          </button>
        );
      })}
    </nav>
  );
}
