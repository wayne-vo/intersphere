import { useEffect, useRef, useState } from "react";
import { Download, RectangleHorizontal, RectangleVertical, Share } from "lucide-react";
import { needsShareSheet, shareFiles } from "@/lib/download";
import type { FilmTexts } from "@/lib/film/draw";
import type { Film } from "@/lib/film/plan";
import { useT } from "@/lib/i18n";
import { Button, Modal, Notice, Segmented } from "@/components/ui";

type State = { kind: "ask" } | { kind: "busy"; progress: number } | { kind: "done"; file: File; url: string } | { kind: "error"; supported: boolean };

/** Makes an MP4 of the film on this device, then hands it over: share sheet on iPhone and iPad, download elsewhere. */
export function SaveFilm({ plan, song, texts, name, wide: screenWide, onClose }: { plan: (wide: boolean) => Film | null; song: AudioBuffer; texts: FilmTexts; name: string; wide: boolean; onClose: () => void }) {
  const { t } = useT();
  const [wide, setWide] = useState(screenWide);
  const [state, setState] = useState<State>({ kind: "ask" });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const url = state.kind === "done" ? state.url : null;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const start = async () => {
    const film = plan(wide);
    if (!film) return;
    const control = (abort.current = new AbortController());
    setState({ kind: "busy", progress: 0 });
    const { saveFilm, NotSupported } = await import("@/lib/film/save");
    try {
      const blob = await saveFilm(film, song, texts, (progress) => !control.signal.aborted && setState({ kind: "busy", progress }), control.signal);
      const file = new File([blob], `${name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "film"}.mp4`, { type: "video/mp4" });
      setState({ kind: "done", file, url: URL.createObjectURL(blob) });
    } catch (err) {
      if (control.signal.aborted) return;
      console.warn("film", err);
      setState({ kind: "error", supported: !(err instanceof NotSupported) });
    }
  };
  const canShare = state.kind === "done" && !!navigator.canShare?.({ files: [state.file] });

  return (
    <Modal open onClose={onClose} title={t("film.save")}>
      {state.kind === "busy" ? (
        <div className="space-y-4">
          <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={Math.round(state.progress * 100)}>
            <div className="bg-accent-gradient h-full rounded-full transition-[width] duration-300" style={{ width: `${state.progress * 100}%` }} />
          </div>
          <p className="text-[13.5px] text-muted">{t("film.saving", { n: Math.round(state.progress * 100) })}</p>
          <Button size="lg" className="w-full" onClick={onClose}>
            {t("common.cancel")}
          </Button>
        </div>
      ) : state.kind === "done" ? (
        <div className="space-y-4">
          <video src={state.url} controls playsInline className="mx-auto max-h-[45dvh] rounded-2xl bg-black" />
          <div className="flex gap-2">
            {!needsShareSheet() && (
              <a href={state.url} download={state.file.name} className="bg-accent-gradient flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl text-[15px] font-semibold text-accent-fg">
                <Download className="size-5" />
                {t("film.download")}
              </a>
            )}
            {canShare && (
              <Button variant={needsShareSheet() ? "primary" : undefined} size="lg" className="flex-1" onClick={() => void shareFiles([state.file], "share")}>
                <Share className="size-5" />
                {t("film.share")}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <Segmented<"tall" | "wide">
            className="w-full"
            value={wide ? "wide" : "tall"}
            onChange={(v) => setWide(v === "wide")}
            options={[
              { value: "tall", label: t("film.tall"), icon: <RectangleVertical className="size-4" /> },
              { value: "wide", label: t("film.wide"), icon: <RectangleHorizontal className="size-4" /> },
            ]}
          />
          <p className="text-[13px] text-subtle">{t("film.saveHint")}</p>
          {state.kind === "error" && <Notice tone="danger">{t(state.supported ? "film.saveFailed" : "film.notSupported")}</Notice>}
          <Button variant="primary" size="lg" className="w-full" onClick={() => void start()}>
            {t("film.make")}
          </Button>
        </div>
      )}
    </Modal>
  );
}
