import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Music, RotateCcw, X } from "lucide-react";
import type { Film, Length } from "@/lib/film/plan";
import { LENGTHS } from "@/lib/film/plan";
import type { FilmSettings } from "@/lib/film/settings";
import { MOODS, type Mood, type Song } from "@/lib/film/songs";
import { useT } from "@/lib/i18n";
import { thumb } from "@/lib/photos";
import { Input, Modal, Notice, Segmented } from "@/components/ui";
import { SongPicker } from "./SongPicker";

/** Mood, length, title, music and photos of a film. Every change counts at once. */
export function FilmOptions({
  settings,
  song,
  songFailed,
  ownTitle,
  film,
  onChange,
  onLeaveOut,
  onClose,
}: {
  settings: FilmSettings;
  song: Song;
  songFailed: boolean;
  ownTitle: string;
  film: Film | null;
  onChange: (patch: Partial<FilmSettings>) => void;
  /** Missing while only one photo is left. */
  onLeaveOut?: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const [picking, setPicking] = useState(false);
  const [title, setTitle] = useState(settings.title ?? ownTitle);
  // Saved once typing stops: every change makes the film anew.
  useEffect(() => {
    const next = title.trim() && title.trim() !== ownTitle ? title.trim() : undefined;
    if (next === settings.title) return;
    const h = window.setTimeout(() => onChange({ title: next }), 500);
    return () => window.clearTimeout(h);
  }, [title, ownTitle, settings.title, onChange]);
  const close = () => {
    const next = title.trim() && title.trim() !== ownTitle ? title.trim() : undefined;
    if (next !== settings.title) onChange({ title: next });
    onClose();
  };

  if (picking) return <SongPicker current={song} mood={settings.mood} onPick={(id) => (onChange({ song: id }), setPicking(false))} onClose={() => setPicking(false)} />;
  const shots = film?.clips.flatMap((c) => c.shots.map((s) => s.asset)) ?? [];
  return (
    <Modal open onClose={close} title={t("film.adjust")}>
      <div className="no-scrollbar max-h-[70dvh] space-y-4 overflow-y-auto">
        <Row label={t("film.mood")}>
          {/* A new mood brings its own music, unless the song is the user's. */}
          <Segmented<Mood>
            className="w-full"
            value={settings.mood}
            onChange={(mood) => onChange({ mood, song: song.id.startsWith("nc:") ? song.id : undefined })}
            options={MOODS.map((m) => ({ value: m, label: t(`film.mood.${m}`) }))}
          />
        </Row>
        <Row label={t("film.length")}>
          <Segmented<Length> className="w-full" value={settings.length} onChange={(length) => onChange({ length })} options={LENGTHS.map((l) => ({ value: l, label: t(`film.length.${l}`) }))} />
        </Row>
        <Row label={t("film.name")}>
          <Input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder={ownTitle} />
        </Row>
        <div>
          <button onClick={() => setPicking(true)} className="flex h-12 w-full items-center gap-3 rounded-2xl border border-line px-3 text-left hover:bg-surface-2">
            <Music className="size-5 shrink-0 text-accent" />
            <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium">{song.title}</span>
            <span className="text-[13px] text-subtle">{t("film.music")}</span>
            <ChevronRight className="size-4 shrink-0 text-subtle" />
          </button>
          {songFailed && (
            <div className="mt-2">
              <Notice tone="danger">{t("film.songFailed")}</Notice>
            </div>
          )}
        </div>
        <div>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <span className="text-[13px] font-semibold">{t("film.photos", { n: shots.length })}</span>
            {settings.without.length > 0 && (
              <button onClick={() => onChange({ without: [] })} className="flex items-center gap-1 text-[13px] font-semibold text-accent">
                <RotateCcw className="size-3.5" />
                {t("film.bringBack", { n: settings.without.length })}
              </button>
            )}
          </div>
          <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-6">
            {shots.map((a) => (
              <button
                key={a.id}
                onClick={() => onLeaveOut?.(a.id)}
                disabled={!onLeaveOut}
                aria-label={t("film.leaveOut")}
                title={t("film.leaveOut")}
                className="group relative aspect-square overflow-hidden rounded-xl bg-surface-2"
              >
                <img src={thumb(a.id)} alt="" loading="lazy" className="size-full object-cover transition group-hover:opacity-70" />
                {onLeaveOut && (
                  <span className="absolute top-1 right-1 rounded-full bg-black/60 p-0.5 text-white">
                    <X className="size-3" />
                  </span>
                )}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[12.5px] text-subtle">{t("film.photosHint")}</p>
        </div>
      </div>
    </Modal>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[13px] font-semibold">{label}</div>
      {children}
    </div>
  );
}
