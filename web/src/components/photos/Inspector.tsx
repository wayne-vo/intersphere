import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Camera, Download, ExternalLink, Heart, ImageIcon, Images, MapPin, PanelRightClose, PanelRightOpen, Play, UserRound } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { download } from "@/lib/download";
import { dateText } from "@/lib/intl";
import { formatBytes } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { original, thumb, useAssetInfo, useIsMine, type AssetInfo } from "@/lib/photos";
import { setPhotoPanel } from "@/lib/photoGrid";
import { useMedia } from "@/components/files/Inspector";
import { DetailsActions, EditDetailsDialog } from "./EditDetails";
import { useIsDesktop } from "@/components/files/FileCollection";
import { Button, Spinner, cn } from "@/components/ui";

const KEY = "intersphere.photos.inspector";
const PANEL_PX = 340 + 24;

function readPref() {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
}

/** Wide desktop screens (≥ 1280 px) get an info panel next to the photos; it can be hidden. */
export function usePhotoPanel(enabled: boolean) {
  const desktop = useIsDesktop();
  const wide = useMedia("(min-width: 1280px)");
  const [open, setOpenState] = useState(readPref);
  const setOpen = (v: boolean) => {
    setOpenState(v);
    try {
      localStorage.setItem(KEY, v ? "1" : "0");
    } catch {
      /* private mode */
    }
  };
  const available = enabled && desktop && wide;
  const shown = available && open;
  // The grid's column count follows the content width: leave room for the panel.
  useEffect(() => {
    setPhotoPanel(shown ? PANEL_PX : 0);
    return () => setPhotoPanel(0);
  }, [shown]);
  return { available, shown, setOpen };
}

export function PanelToggle({ onOpen }: { onOpen: () => void }) {
  const { t } = useT();
  return (
    <button onClick={onOpen} className="rounded-xl border border-line bg-surface p-2 text-muted hover:text-fg" title={t("inspector.show")} aria-label={t("inspector.show")}>
      <PanelRightOpen className="size-4" />
    </button>
  );
}

/**
 * Info panel for photos: the selected photo (or the one viewed last) with EXIF, a map,
 * albums and people; for several selected photos a short summary.
 */
/**
 * When the timeline scrolls in its own frame (newest at the bottom), the page does not scroll:
 * the panel then ends where the frame ends (components/photos/Frame.tsx sets --photo-frame-end).
 */
function useFrameEnd() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const el = ref.current;
      if (!el) return;
      const end = parseFloat(root.style.getPropertyValue("--photo-frame-end"));
      el.style.maxHeight = end ? `${Math.max(200, end - el.getBoundingClientRect().top)}px` : "";
    };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(root, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", apply);
    return () => {
      mo.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, []);
  return ref;
}

export function PhotoInspector({ selected, focus, onClose }: { selected: string[]; focus: string | null; onClose: () => void }) {
  const { t } = useT();
  const id = selected.length === 1 ? selected[0] : selected.length === 0 ? focus : null;
  const ref = useFrameEnd();
  return (
    <aside ref={ref} className="sticky top-6 flex max-h-[calc(100dvh-3rem)] w-[340px] shrink-0 flex-col self-start overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-line pr-2 pl-5">
        <span className="text-[12px] font-bold tracking-[0.08em] text-subtle uppercase">
          {selected.length > 1 ? t("files.selectedCount", { n: selected.length }) : t("photos.info")}
        </span>
        <button onClick={onClose} className="rounded-lg p-1.5 text-subtle hover:bg-surface-2 hover:text-fg" title={t("inspector.hide")} aria-label={t("inspector.hide")}>
          <PanelRightClose className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {selected.length > 1 ? <Many ids={selected} /> : id ? <One key={id} id={id} /> : <Nothing />}
      </div>
    </aside>
  );
}

function Nothing() {
  const { t } = useT();
  return (
    <div className="flex flex-col items-center gap-3 p-8 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-surface-2 text-subtle">
        <ImageIcon className="size-7" />
      </span>
      <p className="text-[13.5px] text-muted">{t("photos.inspector.hint")}</p>
    </div>
  );
}

function One({ id }: { id: string }) {
  const { t, locale } = useT();
  const info = useAssetInfo(id);
  const [editing, setEditing] = useState(false);
  const qc = useQueryClient();
  const fav = useMutation({
    mutationFn: (favorite: boolean) => api("/photos/favorite", { method: "PUT", body: { ids: [id], favorite } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["photos"] }),
  });
  const d = info.data;
  const mine = useIsMine()(d?.owner);
  return (
    <div className="space-y-5 p-5">
      <div className="relative flex max-h-[300px] items-center justify-center overflow-hidden rounded-2xl border border-line bg-surface-2">
        <img src={thumb(id, "preview")} alt="" className="max-h-[300px] w-full object-contain" />
        {d?.type === "VIDEO" && (
          <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white">
            <Play className="size-3 fill-current" />
            {t("kind.video")}
          </span>
        )}
      </div>
      {info.isLoading ? (
        <Spinner />
      ) : d ? (
        <>
          <div>
            <h3 className="font-display text-[16px] leading-snug font-bold break-words">{d.fileName}</h3>
            <div className="mt-0.5 text-[13px] text-muted">
              {dateText(new Date(d.createdAt), locale, { weekday: "short", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {mine && (
              <Button size="sm" icon={<Heart className={cn("size-3.5", d.favorite && "fill-rose-500 text-rose-500")} />} loading={fav.isPending} onClick={() => fav.mutate(!d.favorite)}>
                {t(d.favorite ? "photos.unfavorite" : "files.favorite")}
              </Button>
            )}
            <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => download({ url: original(id), name: d.fileName })}>
              {t("files.download")}
            </Button>
          </div>
          {d.description && <p className="text-[13.5px] text-muted">{d.description}</p>}
          <dl className="space-y-3 text-[13px]">
            <Fact icon={<ImageIcon />} title={[d.width && d.height ? `${d.width} × ${d.height}` : null, d.size ? formatBytes(d.size, locale) : null].filter(Boolean).join(" · ") || "—"}>
              {d.mime}
            </Fact>
            {d.camera && (
              <Fact icon={<Camera />} title={d.camera}>
                {[d.lens, d.exposure].filter(Boolean).join(" · ")}
              </Fact>
            )}
            {d.place && <Fact icon={<MapPin />} title={d.place} />}
          </dl>
          <DetailsActions id={id} onEdit={mine ? () => setEditing(true) : undefined} />
          {editing && <EditDetailsDialog ids={[id]} onClose={() => setEditing(false)} />}
          {d.lat != null && d.lon != null && <MapBox lat={d.lat} lon={d.lon} />}
          {d.albums.length > 0 && (
            <section>
              <SectionTitle>{t("photos.albums")}</SectionTitle>
              <div className="flex flex-wrap gap-1.5">
                {d.albums.map((a) => (
                  <Link key={a.id} to={`/photos/albums/${a.id}`} className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[12.5px] font-medium hover:bg-surface-2">
                    <Images className="size-3.5 text-muted" />
                    {a.name}
                  </Link>
                ))}
              </div>
            </section>
          )}
          {d.people.length > 0 && (
            <section>
              <SectionTitle>{t("photos.people")}</SectionTitle>
              <div className="flex flex-wrap gap-1.5">
                {d.people.map((p) => (
                  <Link key={p.id} to={`/photos/people/${p.id}`} className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[12.5px] font-medium hover:bg-surface-2">
                    <UserRound className="size-3.5 text-muted" />
                    {p.name}
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}

/** OpenStreetMap embed: loads only when the panel shows a photo with a location. */
function MapBox({ lat, lon }: { lat: number; lon: number }) {
  const { t } = useT();
  const d = 0.01;
  const bbox = [lon - d * 1.6, lat - d, lon + d * 1.6, lat + d].map((n) => n.toFixed(5)).join(",");
  const link = `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lon.toFixed(5)}#map=15/${lat.toFixed(5)}/${lon.toFixed(5)}`;
  return (
    <div className="overflow-hidden rounded-2xl border border-line">
      <iframe
        title={t("photos.inspector.map")}
        src={`https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat.toFixed(5)},${lon.toFixed(5)}`}
        className="block h-[180px] w-full border-0"
        loading="lazy"
        referrerPolicy="no-referrer"
      />
      <a href={link} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-[12.5px] font-medium text-muted hover:text-fg">
        {t("photos.inspector.openMap")}
        <ExternalLink className="size-3.5" />
      </a>
    </div>
  );
}

function Many({ ids }: { ids: string[] }) {
  const { t } = useT();
  return (
    <div className="space-y-4 p-5">
      <div className="grid grid-cols-3 gap-1.5">
        {ids.slice(0, 9).map((id) => (
          <img key={id} src={thumb(id)} alt="" className="aspect-square w-full rounded-lg object-cover" />
        ))}
      </div>
      {ids.length > 9 && <p className="text-[12.5px] text-subtle">{t("photos.inspector.more", { n: ids.length - 9 })}</p>}
      <p className="text-[13px] text-muted">{t("photos.inspector.bulkHint")}</p>
    </div>
  );
}

function Fact({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex gap-3 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-subtle">
      {icon}
      <div className="min-w-0">
        <dt className="font-medium break-words">{title}</dt>
        {children && <dd className="text-[12.5px] break-words text-muted">{children}</dd>}
      </div>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h4 className="mb-2 text-[11.5px] font-bold tracking-[0.08em] text-subtle uppercase">{children}</h4>;
}

export type { AssetInfo };
