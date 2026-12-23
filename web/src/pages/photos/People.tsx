import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CheckCircle2, Eye, EyeOff, Merge, MoreHorizontal, PencilLine, X } from "lucide-react";
import { errorMessage, useT } from "@/lib/i18n";
import { formatNumber } from "@/lib/format";
import { personThumb, useAllPeople, type Person } from "@/lib/photos";
import { usePref } from "@/lib/prefs";
import { useIsDesktop } from "@/components/files/FileCollection";
import { PinButton } from "@/components/PinButton";
import { PhotoFrame } from "@/components/photos/Frame";
import { HiddenMark, MergeDialog, MergeWithDialog, NameDialog, Picked, useSetHidden } from "@/components/photos/PeopleDialogs";
import { BarButton, BarPanelButton, BarSelectButton, PhotoDock, PhotoTopBar, ROUND_PIN } from "@/components/photos/PhoneChrome";
import { PhotoSelectionProvider, WithPhotoPanel } from "@/components/photos/Selection";
import { Modal, Notice, Spinner, cn } from "@/components/ui";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { Empty, NEWEST_LAST_PREF, PagedGrid, PhotoOptionsSheet, useBack, useImmichConnected } from "./PhotosPage";

/** All people: a tap on "Name hinzufügen" names someone, "Auswählen" merges or hides several at once. */
export function People({ onSelecting }: { onSelecting: (on: boolean) => void }) {
  const { t, locale } = useT();
  const people = useAllPeople();
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [naming, setNaming] = useState<Person | null>(null);
  const [merging, setMerging] = useState(false);
  const hide = useSetHidden(() => setPicked(null));
  // The section dock makes room for the bar with the actions.
  const selecting = !!picked;
  useEffect(() => {
    onSelecting(selecting);
    return () => onSelecting(false);
  }, [selecting, onSelecting]);

  if (people.isLoading) return <Spinner className="mx-4" />;
  if (people.isError) return <Notice tone="danger">{errorMessage(t, people.error)}</Notice>;
  const all = people.data ?? [];
  if (!all.length) return <Empty text={t("photos.noPeople")} />;
  const hiddenCount = all.filter((p) => p.hidden).length;
  const shown = all.filter((p) => p.hidden === hiddenOnly);
  const list = [...shown.filter((p) => p.name), ...shown.filter((p) => !p.name)];
  const chosen = picked ? all.filter((p) => picked.has(p.id)) : [];
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const chip = "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold transition [&>svg]:size-4";

  return (
    <div className="px-4 sm:px-0">
      <div className="mb-4 flex flex-wrap gap-2">
        <button onClick={() => setPicked(picked ? null : new Set())} className={cn(chip, picked ? "border-transparent bg-accent text-white" : "border-line bg-surface text-muted hover:text-fg")}>
          <CheckCircle2 />
          {picked ? t("common.done") : t("files.select")}
        </button>
        {(hiddenCount > 0 || hiddenOnly) && (
          <button
            onClick={() => (setHiddenOnly(!hiddenOnly), setPicked(null))}
            aria-pressed={hiddenOnly}
            className={cn(chip, hiddenOnly ? "border-transparent bg-fg text-bg" : "border-line bg-surface text-muted hover:text-fg")}
          >
            <EyeOff />
            {t("people.hidden")} ({formatNumber(hiddenCount, locale)})
          </button>
        )}
      </div>
      {!list.length && <Empty text={t(hiddenOnly ? "people.noHidden" : "photos.noPeople")} />}
      <div className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8 2xl:grid-cols-10 min-[1900px]:grid-cols-12">
        {list.map((p) => {
          const on = !!picked?.has(p.id);
          const face = (
            <span className="relative block w-full max-w-[120px]">
              <span
                className={cn(
                  "block aspect-square overflow-hidden rounded-full bg-surface-2 shadow-card ring-transparent transition",
                  on ? "ring-[3px] ring-accent" : "ring-2 group-hover:ring-[var(--svc-immich)]",
                )}
              >
                <img src={personThumb(p.id)} alt="" loading="lazy" className={cn("size-full object-cover", p.hidden && !on && "opacity-60")} />
              </span>
              {on ? <Picked /> : p.hidden && <HiddenMark />}
            </span>
          );
          const label = "mt-2 w-full truncate text-[13.5px] font-semibold";
          if (picked)
            return (
              <button key={p.id} aria-pressed={on} onClick={() => toggle(p.id)} className="group flex min-w-0 flex-col items-center text-center">
                {face}
                <span className={cn(label, !p.name && "text-subtle")}>{p.name || t("photos.unnamed")}</span>
              </button>
            );
          return (
            <div key={p.id} className="group flex min-w-0 flex-col items-center text-center">
              <Link to={`/photos/people/${p.id}`} className="flex w-full flex-col items-center" aria-label={p.name || t("photos.unnamed")}>
                {face}
                {p.name && <span className={label}>{p.name}</span>}
              </Link>
              {!p.name && (
                <button onClick={() => setNaming(p)} className={cn(label, "text-accent")}>
                  {t("people.add")}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {picked && <div className="h-28" aria-hidden />}

      {picked && (
        <div className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-40 mx-auto max-w-md rounded-3xl border border-line bg-surface p-2 shadow-float md:bottom-6">
          <div className="flex items-center justify-between px-2 pb-1.5 text-[13px]">
            <button onClick={() => setPicked(null)} className="flex items-center gap-1 font-semibold text-accent">
              <X className="size-4" />
              {t("common.cancel")}
            </button>
            <span className="font-semibold">{picked.size ? t("files.selectedCount", { n: picked.size }) : t("people.tap")}</span>
            <span className="w-16" />
          </div>
          {hide.error && <Notice tone="danger">{errorMessage(t, hide.error)}</Notice>}
          <div className="grid grid-cols-2 gap-1">
            <Action icon={<Merge />} label={t("people.merge")} disabled={chosen.length < 2} onClick={() => setMerging(true)} />
            <Action
              icon={hiddenOnly ? <Eye /> : <EyeOff />}
              label={t(hiddenOnly ? "people.unhide" : "people.hide")}
              disabled={!chosen.length || hide.isPending}
              onClick={() => hide.mutate({ ids: chosen.map((p) => p.id), hidden: !hiddenOnly })}
            />
          </div>
        </div>
      )}
      {naming && <NameDialog person={naming} onClose={() => setNaming(null)} />}
      {merging && chosen.length > 1 && <MergeDialog people={chosen} onClose={() => setMerging(false)} onDone={() => (setMerging(false), setPicked(null))} />}
    </div>
  );
}

function Action({ icon, label, disabled, onClick }: { icon: ReactNode; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} disabled={disabled} className="flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 py-2 text-[12px] font-medium hover:bg-surface-2 disabled:opacity-40 [&>svg]:size-5">
      {icon}
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}

export function PersonPage() {
  const { t } = useT();
  const id = useParams().id!;
  const navigate = useNavigate();
  const people = useAllPeople();
  const person = people.data?.find((p) => p.id === id);
  const name = person?.name;
  const { isLoading, connected } = useImmichConnected();
  const desktop = useIsDesktop();
  const [newestLast] = usePref(NEWEST_LAST_PREF, false);
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState<"menu" | "name" | "merge" | null>(null);
  const hide = useSetHidden(() => setDialog(null));
  const back = useBack("/photos?tab=people");
  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;
  const merged = (into: string) => {
    setDialog(null);
    if (into !== id) navigate(`/photos/people/${into}`, { replace: true });
  };
  const row = "flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-medium hover:bg-surface-2 [&>svg]:size-5 [&>svg]:text-muted";
  return (
    <PhotoSelectionProvider key={id} inspector={desktop}>
      <div className="-mx-4 sm:mx-0">
        <PhotoTopBar
          back={{ label: t("photos.people"), onClick: back }}
          title={
            <span className="flex min-w-0 items-center gap-2.5 md:gap-3.5">
              <img src={personThumb(id)} alt="" className="size-8 shrink-0 rounded-full object-cover md:size-12 md:shadow-card" />
              {person && !name ? (
                <button onClick={() => setDialog("name")} className="truncate text-accent">
                  {t("people.add")}
                </button>
              ) : (
                <span className="truncate">{name || " "}</span>
              )}
            </span>
          }
          actions={
            <>
              {desktop && <PinButton spec={{ kind: "person", target: id, label: name || t("photos.unnamed") }} className={ROUND_PIN} />}
              {desktop && <BarPanelButton />}
              <BarSelectButton />
              <BarButton label={t("photos.options")} onClick={() => setSheet(true)}>
                <MoreHorizontal />
              </BarButton>
              {person && (
                <BarButton label={t("files.actions")} onClick={() => setDialog("menu")}>
                  <PencilLine />
                </BarButton>
              )}
            </>
          }
        />
        <WithPhotoPanel>
          <PhotoFrame stickBottom={newestLast} footer={<PhotoDock current="people" />}>
            <PagedGrid queryKey={["photos", "person", id]} path={`/photos/people/${id}/assets`} empty={t("photos.empty")} phone reversed={newestLast} />
          </PhotoFrame>
        </WithPhotoPanel>
      </div>
      <PhotoOptionsSheet open={sheet} onClose={() => setSheet(false)} grid />
      {person && (
        <Modal open={dialog === "menu"} onClose={() => setDialog(null)} title={name || t("photos.unnamed")}>
          <div className="overflow-hidden rounded-2xl border border-line">
            <button className={row} onClick={() => setDialog("name")}>
              <PencilLine />
              {t(name ? "people.rename" : "people.add")}
            </button>
            <button className={cn(row, "border-t border-line")} onClick={() => setDialog("merge")}>
              <Merge />
              {t("people.mergeWith")}
            </button>
            <button className={cn(row, "border-t border-line")} disabled={hide.isPending} onClick={() => hide.mutate({ ids: [id], hidden: !person.hidden })}>
              {person.hidden ? <Eye /> : <EyeOff />}
              {t(person.hidden ? "people.unhide" : "people.hide")}
            </button>
          </div>
          <p className="mt-3 px-1 text-[12.5px] text-subtle">{t("people.hideHint")}</p>
          {hide.error && <Notice tone="danger">{errorMessage(t, hide.error)}</Notice>}
        </Modal>
      )}
      {person && dialog === "name" && <NameDialog person={person} onClose={() => setDialog(null)} onMerged={merged} />}
      {person && dialog === "merge" && <MergeWithDialog person={person} onClose={() => setDialog(null)} onDone={merged} />}
    </PhotoSelectionProvider>
  );
}
