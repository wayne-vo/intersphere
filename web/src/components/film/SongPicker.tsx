import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Folder, Music, Pause, Play } from "lucide-react";
import { useConnections } from "@/lib/api";
import { fileKind, parentOf, sortEntries, useFolder } from "@/lib/files";
import { MAX_SONG_BYTES } from "@/lib/film/sound";
import { MOODS, ownSong, SONGS, type Mood, type Song } from "@/lib/film/songs";
import { errorMessage, useT } from "@/lib/i18n";
import { Modal, Notice, Segmented, Spinner, cn } from "@/components/ui";

const LAST = "intersphere.film.musicFolder";
const lastFolder = () => {
  try {
    return localStorage.getItem(LAST) ?? "/";
  } catch {
    return "/";
  }
};

/** The songs that come along, or a file from the user's Nextcloud; each can be listened to first. */
export function SongPicker({ current, mood, onPick, onClose }: { current: Song; mood: Mood; onPick: (id: string) => void; onClose: () => void }) {
  const { t } = useT();
  const nc = useConnections().data?.find((c) => c.service === "nextcloud")?.connected;
  const [from, setFrom] = useState<"ours" | "own">(current.id.startsWith("nc:") ? "own" : "ours");
  const [heard, setHeard] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => () => audio.current?.pause(), []);
  const listen = (song: Song) => {
    const el = audio.current!;
    if (heard === song.id) {
      el.pause();
      return setHeard(null);
    }
    el.src = song.url;
    void el.play().catch(() => setHeard(null));
    setHeard(song.id);
  };
  const row = (song: Song) => <SongRow key={song.id} song={song} chosen={song.id === current.id} playing={heard === song.id} onListen={() => listen(song)} onPick={() => onPick(song.id)} />;
  return (
    <Modal open onClose={onClose} title={t("film.music")}>
      <audio ref={audio} onEnded={() => setHeard(null)} />
      {nc && (
        <Segmented
          className="mb-3 w-full"
          value={from}
          onChange={(v) => {
            audio.current?.pause();
            setHeard(null);
            setFrom(v);
          }}
          options={[
            { value: "ours", label: t("film.ours") },
            { value: "own", label: t("film.own") },
          ]}
        />
      )}
      {from === "own" && nc ? (
        <OwnSongs row={row} />
      ) : (
        <>
          <div className="no-scrollbar h-80 overflow-y-auto">
            {[mood, ...MOODS.filter((m) => m !== mood)].map((m) => (
              <div key={m} className="mb-3">
                <div className="mb-1 px-1 text-[12.5px] font-semibold text-subtle">{t(`film.mood.${m}`)}</div>
                {SONGS.filter((s) => s.mood === m).map(row)}
              </div>
            ))}
          </div>
          <p className="mt-3 text-[12.5px] text-subtle">{t("film.creditHint")}</p>
        </>
      )}
    </Modal>
  );
}

function SongRow({ song, chosen, playing, onListen, onPick }: { song: Song; chosen: boolean; playing: boolean; onListen: () => void; onPick: () => void }) {
  const { t } = useT();
  return (
    <div className={cn("flex items-center gap-2 rounded-xl pr-3 pl-1", chosen ? "bg-surface-2" : "hover:bg-surface-2")}>
      <button onClick={onListen} className="flex size-10 shrink-0 items-center justify-center rounded-full text-accent" aria-label={t(playing ? "slideshow.pause" : "film.listen", { name: song.title })}>
        {playing ? <Pause className="size-4.5 fill-current" /> : <Play className="size-4.5 fill-current" />}
      </button>
      <button onClick={onPick} className="flex h-12 min-w-0 flex-1 items-center gap-2 text-left">
        <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium">{song.title}</span>
        {chosen && <Check className="size-4.5 shrink-0 text-accent" />}
      </button>
    </div>
  );
}

function OwnSongs({ row }: { row: (song: Song) => React.ReactNode }) {
  const { t } = useT();
  const [dir, setDir] = useState(lastFolder);
  const folder = useFolder(dir);
  const go = (to: string) => {
    setDir(to);
    try {
      localStorage.setItem(LAST, to);
    } catch {
      /* private mode */
    }
  };
  const items = sortEntries(folder.data?.items ?? [], "name", 1);
  const dirs = items.filter((i) => i.type === "dir");
  const songs = items.filter((i) => i.type === "file" && fileKind(i) === "audio");
  return (
    <>
      <div className="mb-2 flex min-h-8 items-center gap-1 text-[13.5px]">
        {dir !== "/" && (
          <button onClick={() => go(parentOf(dir))} className="mr-1 rounded-lg p-1 text-accent hover:bg-surface-2" aria-label={t("common.back")}>
            <ChevronLeft className="size-4" />
          </button>
        )}
        <span className="truncate font-semibold">{dir.split("/").filter(Boolean).pop() ?? t("files.root")}</span>
      </div>
      <div className="no-scrollbar h-80 overflow-y-auto">
        {folder.isLoading ? (
          <Spinner className="m-4" />
        ) : folder.isError ? (
          <Notice tone="danger">{errorMessage(t, folder.error)}</Notice>
        ) : (
          <>
            {dirs.map((d) => (
              <button key={d.path} onClick={() => go(d.path)} className="flex h-12 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-surface-2">
                <Folder className="size-5 shrink-0 text-accent" fill="currentColor" fillOpacity={0.2} />
                <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium">{d.name}</span>
                <ChevronRight className="size-4 shrink-0 text-subtle" />
              </button>
            ))}
            {songs.map((s) =>
              s.size > MAX_SONG_BYTES ? (
                <div key={s.path} className="flex h-12 items-center gap-3 px-3 text-[14.5px] text-subtle">
                  <Music className="size-5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{s.name}</span>
                  <span className="shrink-0 text-[12.5px]">{t("film.tooLarge")}</span>
                </div>
              ) : (
                row(ownSong(s.path))
              ),
            )}
            {!songs.length && <p className="p-4 text-center text-[13.5px] text-subtle">{t("film.noSongs")}</p>}
          </>
        )}
      </div>
    </>
  );
}
