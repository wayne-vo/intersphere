import { useCallback, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, EyeOff } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { personThumb, useAllPeople, type Person } from "@/lib/photos";
import { Button, Input, Modal, Notice, Spinner, cn } from "@/components/ui";

/**
 * Looking after people: naming, merging, hiding. All of it is stored in Immich only, so the Immich apps show
 * the same. Merging cannot be undone there – it always goes through MergeDialog.
 */

/** A handler that never changes: Modal puts the focus back to its first field whenever onClose does. */
function useStable(fn: () => void) {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback(() => latest.current(), []);
}

function useRefreshPeople() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ["photos"], predicate: (q) => ["people", "person", "asset"].includes(String(q.queryKey[1])) });
}

export function useSetHidden(onDone?: () => void) {
  const refresh = useRefreshPeople();
  return useMutation({
    mutationFn: (v: { ids: string[]; hidden: boolean }) => api("/photos/people/hidden", { method: "PUT", body: v }),
    onSuccess: () => (refresh(), onDone?.()),
  });
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

export function Face({ person, size = "size-16", className }: { person: Person; size?: string; className?: string }) {
  return <img src={personThumb(person.id)} alt="" loading="lazy" className={cn("shrink-0 rounded-full bg-surface-2 object-cover", size, className)} />;
}

/**
 * Name a person. Names already in use are offered while typing: picking one (or typing exactly that name)
 * means "the same person", which leads to merging.
 */
export function NameDialog({ person, onClose, onMerged }: { person: Person; onClose: () => void; onMerged?: (into: string) => void }) {
  const { t } = useT();
  const close = useStable(onClose);
  const refresh = useRefreshPeople();
  const all = useAllPeople();
  const [name, setName] = useState(person.name);
  const [twin, setTwin] = useState<Person | null>(null);
  const [merge, setMerge] = useState<Person | null>(null);
  const others = useMemo(() => (all.data ?? []).filter((p) => p.id !== person.id && p.name), [all.data, person.id]);
  const q = norm(name);
  const hits = q && q !== norm(person.name) ? others.filter((p) => norm(p.name).includes(q)).slice(0, 6) : [];
  const save = useMutation({
    mutationFn: () => api(`/photos/people/${person.id}/name`, { method: "PUT", body: { name: name.trim() } }),
    onSuccess: () => (refresh(), close()),
  });
  if (merge) return <MergeDialog people={[merge, person]} onClose={onClose} onDone={(into) => (onMerged?.(into), onClose())} />;
  return (
    <Modal open onClose={close} title={person.name ? t("people.rename") : t("people.nameTitle")}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const same = others.find((p) => norm(p.name) === q);
          if (same && q && q !== norm(person.name)) setTwin(same);
          else save.mutate();
        }}
      >
        <div className="flex items-center gap-4">
          <Face person={person} />
          <Input value={name} onChange={(e) => (setName(e.target.value), setTwin(null))} placeholder={t("people.name")} maxLength={200} autoComplete="off" autoFocus />
        </div>
        {twin ? (
          <div className="space-y-3 rounded-2xl border border-line p-4">
            <div className="flex items-center gap-3">
              <Face person={twin} size="size-12" />
              <p className="text-[14.5px] font-medium">{t("people.same", { name: twin.name })}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="primary" onClick={() => setMerge(twin)}>
                {t("people.sameYes")}
              </Button>
              <Button type="button" loading={save.isPending} onClick={() => save.mutate()}>
                {t("people.sameNo")}
              </Button>
            </div>
          </div>
        ) : (
          hits.length > 0 && (
            <div>
              <p className="mb-2 text-[12.5px] text-subtle">{t("people.existing")}</p>
              <div className="flex flex-wrap gap-2">
                {hits.map((p) => (
                  <button key={p.id} type="button" onClick={() => setMerge(p)} className="flex max-w-full items-center gap-2 rounded-full border border-line py-1 pr-3.5 pl-1 text-[14px] font-medium hover:bg-surface-2">
                    <Face person={p} size="size-8" />
                    <span className="truncate">{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )
        )}
        {save.error && <Notice tone="danger">{errorMessage(t, save.error)}</Notice>}
        {!twin && (
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={save.isPending} disabled={name.trim() === person.name}>
            {t("common.save")}
          </Button>
        )}
      </form>
    </Modal>
  );
}

/** Confirms a merge. The person that stays gives name and picture; preset is the first one with a name. */
export function MergeDialog({ people, onClose, onDone }: { people: Person[]; onClose: () => void; onDone: (into: string) => void }) {
  const { t } = useT();
  const close = useStable(onClose);
  const refresh = useRefreshPeople();
  const [into, setInto] = useState(() => (people.find((p) => p.name) ?? people[0]).id);
  const run = useMutation({
    mutationFn: () => api<{ failed: string[] }>("/photos/people/merge", { body: { into, ids: people.map((p) => p.id).filter((id) => id !== into) } }),
    onSuccess: (r) => {
      refresh();
      if (!r.failed.length) onDone(into);
    },
  });
  const failed = run.data?.failed.length ?? 0;
  return (
    <Modal open onClose={close} title={t("people.mergeTitle")}>
      <p className="mb-4 text-[14px] text-muted">{t("people.mergeKeep")}</p>
      <div className="mb-4 flex max-h-[40vh] flex-wrap justify-center gap-3 overflow-y-auto py-1" role="radiogroup">
        {people.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={p.id === into} onClick={() => setInto(p.id)} className="w-[84px] text-center">
            <span className="relative inline-block">
              <Face person={p} size="size-[72px]" className={cn("ring-[3px]", p.id === into ? "ring-accent" : "ring-transparent opacity-75")} />
              {p.id === into && <Picked />}
            </span>
            <span className={cn("mt-1.5 block truncate text-[13px]", p.id === into ? "font-bold" : "text-muted")}>{p.name || t("photos.unnamed")}</span>
          </button>
        ))}
      </div>
      <Notice>{t("people.mergeWarn")}</Notice>
      {run.error && <div className="mt-3"><Notice tone="danger">{errorMessage(t, run.error)}</Notice></div>}
      {failed > 0 && <div className="mt-3"><Notice tone="danger">{t("people.mergeFailed", { n: failed })}</Notice></div>}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          {t(failed ? "common.close" : "common.cancel")}
        </Button>
        {!failed && (
          <Button variant="primary" loading={run.isPending} onClick={() => run.mutate()}>
            {t("people.merge")}
          </Button>
        )}
      </div>
    </Modal>
  );
}

export function Picked() {
  return (
    <span className="absolute right-0 bottom-0 flex size-6 items-center justify-center rounded-full border-2 border-surface bg-accent text-white">
      <Check className="size-3.5" strokeWidth={3} />
    </span>
  );
}

/** "Merge with …" from a person's page: choose the others, similar faces first, then confirm. */
export function MergeWithDialog({ person, onClose, onDone }: { person: Person; onClose: () => void; onDone: (into: string) => void }) {
  const { t } = useT();
  const close = useStable(onClose);
  const all = useAllPeople(person.id);
  const [picked, setPicked] = useState<Person[]>([]);
  const [text, setText] = useState("");
  const [confirm, setConfirm] = useState(false);
  const q = norm(text);
  const list = (all.data ?? []).filter((p) => p.id !== person.id && (!q || norm(p.name).includes(q)));
  if (confirm) return <MergeDialog people={[person, ...picked]} onClose={onClose} onDone={onDone} />;
  return (
    <Modal open onClose={close} title={t("people.mergeTitle")}>
      <div className="mb-3 flex items-center gap-3">
        <Face person={person} size="size-12" />
        <p className="text-[13.5px] text-muted">{t("people.pickHint")}</p>
      </div>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("people.search")} autoComplete="off" />
      <div className="mt-3 h-[44vh] overflow-y-auto">
        {all.isLoading ? (
          <Spinner className="mx-auto my-8" />
        ) : all.isError ? (
          <Notice tone="danger">{errorMessage(t, all.error)}</Notice>
        ) : (
          <div className="grid grid-cols-4 gap-x-2 gap-y-3 py-1 sm:grid-cols-5">
            {list.slice(0, 200).map((p) => {
              const on = picked.some((x) => x.id === p.id);
              return (
                <button key={p.id} type="button" aria-pressed={on} onClick={() => setPicked(on ? picked.filter((x) => x.id !== p.id) : [...picked, p])} className="min-w-0 text-center">
                  <span className="relative inline-block">
                    <Face person={p} className={cn("ring-[3px]", on ? "ring-accent" : "ring-transparent", p.hidden && "opacity-50")} />
                    {on ? <Picked /> : p.hidden && <HiddenMark />}
                  </span>
                  <span className="mt-1 block truncate text-[12px] text-muted">{p.name || t("photos.unnamed")}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <Button variant="primary" size="lg" className="mt-3 w-full" disabled={!picked.length} onClick={() => setConfirm(true)}>
        {picked.length ? `${t("people.next")} (${picked.length})` : t("people.next")}
      </Button>
    </Modal>
  );
}

export function HiddenMark() {
  return (
    <span className="absolute right-0 bottom-0 flex size-6 items-center justify-center rounded-full border-2 border-surface bg-surface-2 text-muted">
      <EyeOff className="size-3.5" />
    </span>
  );
}
