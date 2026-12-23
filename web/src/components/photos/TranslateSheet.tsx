import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { Button, Modal, Notice, Spinner } from "@/components/ui";

type Answer = { from: string; to: string } & ({ texts: string[] } | { progress: number });

const select = "h-10 min-w-0 flex-1 rounded-xl border border-line bg-surface-2 px-3 text-[15px] font-medium";

/** Translation of a photo's text, made on our own server (server/src/services/translate.ts). */
export function TranslateSheet({ paragraphs, onClose }: { paragraphs: string[]; onClose: () => void }) {
  const { t, locale } = useT();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [copied, setCopied] = useState(false);
  const languages = useQuery({
    queryKey: ["translate", "languages"],
    queryFn: () => api<{ from: string[]; to: string[] }>("/translate/languages"),
    staleTime: Infinity,
  });
  const answer = useQuery({
    queryKey: ["translate", paragraphs, from, to],
    queryFn: () => api<Answer>("/translate", { body: { texts: paragraphs, ...(from ? { from } : {}), ...(to ? { to } : {}) } }),
    // The first time with a language the server loads its model and reports how far it is.
    refetchInterval: (q) => (q.state.data && "progress" in q.state.data ? 400 : false),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });
  const data = answer.data;
  const text = data && "texts" in data ? data.texts.join("\n") : null;
  useEffect(() => setCopied(false), [text]);

  const names = useMemo(() => new Intl.DisplayNames([locale], { type: "language" }), [locale]);
  const name = (code: string) => names.of(code === "hbs" ? "hr" : code) ?? code;
  const sorted = [...(languages.data?.from ?? [])].sort((a, b) => name(a).localeCompare(name(b), locale));
  const unknown = answer.error instanceof ApiError && answer.error.detail === "unknown_language";

  return (
    <Modal open onClose={onClose} title={t("translate.title")}>
      <div className="mb-4 flex items-center gap-2">
        <select value={from || data?.from || ""} onChange={(e) => setFrom(e.target.value)} aria-label={t("translate.from")} className={select}>
          {!from && !data && <option value="">{t(unknown ? "translate.choose" : "translate.detecting")}</option>}
          {sorted.map((l) => (
            <option key={l} value={l}>
              {name(l)}
            </option>
          ))}
        </select>
        <ArrowRight className="size-4 shrink-0 text-muted" />
        <select value={to || data?.to || ""} onChange={(e) => setTo(e.target.value)} aria-label={t("translate.to")} className={select}>
          {!to && !data && <option value="" />}
          {languages.data?.to.map((l) => (
            <option key={l} value={l}>
              {name(l)}
            </option>
          ))}
        </select>
      </div>
      {text !== null ? (
        <>
          <p className="max-h-[45vh] overflow-y-auto text-[16px] leading-relaxed break-words whitespace-pre-wrap select-text">{text}</p>
          <details className="mt-3 text-[14px] text-muted">
            <summary className="cursor-pointer select-none">{t("translate.original")}</summary>
            <p className="mt-2 max-h-[25vh] overflow-y-auto break-words whitespace-pre-wrap select-text">{paragraphs.join("\n")}</p>
          </details>
          <Button
            size="lg"
            className="mt-5 w-full"
            onClick={() =>
              void navigator.clipboard?.writeText(text).then(
                () => setCopied(true),
                () => undefined,
              )
            }
          >
            {t(copied ? "common.copied" : "common.copy")}
          </Button>
        </>
      ) : answer.error ? (
        <Notice tone={unknown ? "info" : "danger"}>{unknown ? t("translate.unknown") : errorMessage(t, answer.error)}</Notice>
      ) : (
        <p className="flex items-center gap-3 py-4 text-[15px] text-muted" role="status">
          <Spinner className="size-5" />
          {data && "progress" in data ? t("translate.loading", { percent: Math.round(data.progress * 100) }) : t("translate.working")}
        </p>
      )}
    </Modal>
  );
}
