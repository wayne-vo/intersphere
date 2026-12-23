import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpToLine } from "lucide-react";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { thumb, useIsMine, useStack, type Asset } from "@/lib/photos";
import { Spinner, cn } from "@/components/ui";

/**
 * The other photos of a stack (Immich shows only its top photo in the timeline) as a row under the picture.
 * It takes its own row instead of lying over the photo. The user's own stacks can get another top photo.
 */
export function StackStrip({ id, current, hidden, onPick }: { id: string; current: string; hidden: boolean; onPick: (a: Asset) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const isMine = useIsMine();
  const stack = useStack(id).data;
  const setTop = useMutation({
    mutationFn: () => api(`/photos/stacks/${id}`, { method: "PUT", body: { top: current } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["photos"] }),
  });
  // The button for another top photo narrows the row: keep the picked photo in sight.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    row.current?.querySelector("[aria-current=true]")?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [current, stack, hidden]);
  if (hidden || !stack || stack.assets.length < 2) return null;
  const shown = stack.assets.find((a) => a.id === current);
  return (
    <div className="z-10 flex shrink-0 items-center gap-3 bg-black px-3 py-2 pb-[calc(max(0.5rem,env(safe-area-inset-bottom))+3.75rem)] md:justify-center md:pb-3">
      <div ref={row} className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto p-0.5">
        {stack.assets.map((a) => (
          <button
            key={a.id}
            onClick={() => onPick(a)}
            aria-current={a.id === current}
            className={cn("size-12 shrink-0 overflow-hidden rounded-lg ring-2 transition md:size-14", a.id === current ? "ring-white" : "opacity-60 ring-transparent hover:opacity-100")}
          >
            <img src={thumb(a.id)} alt="" className="size-full object-cover" draggable={false} />
          </button>
        ))}
      </div>
      {shown && current !== stack.top && isMine(shown.owner) && (
        <button
          onClick={() => setTop.mutate()}
          disabled={setTop.isPending}
          title={t("photos.stackTopHint")}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[13px] font-semibold hover:bg-white/20"
        >
          {setTop.isPending ? <Spinner className="size-4" /> : <ArrowUpToLine className="size-4" />}
          {t("photos.stackTop")}
        </button>
      )}
    </div>
  );
}
