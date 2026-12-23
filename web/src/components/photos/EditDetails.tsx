import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { Images, MapPin, PencilLine, Search, X } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { useAssetInfo } from "@/lib/photos";
import { Button, Field, Input, Modal, Notice, Spinner, cn } from "@/components/ui";

/**
 * Date, place and description of one photo or of a selection. Everything is saved in Immich, so the Immich
 * apps show the same. For several photos the first one gets the chosen date and the others move along.
 */

interface Place {
  name: string;
  region: string;
  lat: number;
  lon: number;
}

/** Wall-clock time of a photo ("…Z" is only Immich's notation, not UTC) as a date field wants it. */
const fieldDate = (createdAt: string) => createdAt.slice(0, 16);
const minutes = (local: string) => Date.parse(`${local}Z`) / 60_000;

export function EditDetailsDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone?: () => void }) {
  const { t } = useT();
  // A stable handler: Modal puts the focus back to its first field whenever onClose changes.
  const latest = useRef(onClose);
  latest.current = onClose;
  const close = useCallback(() => latest.current(), []);
  const many = ids.length > 1;
  const info = useAssetInfo(ids[0]);
  return (
    <Modal open onClose={close} title={many ? t("photos.edit.titleMany", { n: ids.length }) : t("photos.edit.title")}>
      {info.isLoading ? (
        <Spinner className="mx-auto my-8" />
      ) : info.data ? (
        <Form key={ids[0]} ids={ids} date={fieldDate(info.data.createdAt)} text={info.data.description ?? ""} placeName={info.data.place} onDone={() => (onDone?.(), close())} />
      ) : (
        <Notice tone="danger">{errorMessage(t, info.error)}</Notice>
      )}
    </Modal>
  );
}

function Form({ ids, date, text, placeName, onDone }: { ids: string[]; date: string; text: string; placeName: string | null; onDone: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const many = ids.length > 1;
  const [local, setLocal] = useState(date);
  // For several photos the field starts empty and only counts once something is typed.
  const [description, setDescription] = useState(many ? "" : text);
  const [place, setPlace] = useState<Place | null>(null);

  const newDate = local && local !== date ? local : undefined;
  const newText = many ? description.trim() || undefined : description !== text ? description : undefined;
  const newPlace = place ? { lat: place.lat, lon: place.lon } : undefined;

  const save = useMutation({
    mutationFn: async () => {
      if (!many) return api<{ pending?: boolean }>(`/photos/details/${ids[0]}`, { method: "PUT", body: { local: newDate, description: newText, place: newPlace } });
      await api("/photos/details/bulk", {
        method: "PUT",
        body: { ids, shiftMinutes: newDate ? Math.round(minutes(newDate) - minutes(date)) : undefined, description: newText, place: newPlace },
      });
      // Immich works through the photos one after the other.
      return { pending: !!newDate || !!newPlace };
    },
    onSuccess: (r) => {
      const refresh = () => void qc.invalidateQueries({ queryKey: ["photos"] });
      refresh();
      if (r.pending) for (const s of many ? [5, 20, 60] : [10]) window.setTimeout(refresh, s * 1000);
      onDone();
    },
  });

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label={t("photos.edit.date")} hint={many ? t("photos.edit.dateManyHint") : undefined}>
        {(id) => <Input id={id} type="datetime-local" value={local} max="9999-12-31T23:59" onChange={(e) => setLocal(e.target.value)} className="appearance-none" />}
      </Field>
      <PlaceField value={place} current={many ? null : placeName} onChange={setPlace} />
      <Field label={t("photos.edit.description")} hint={many ? t("photos.edit.descriptionManyHint") : undefined}>
        {(id) => (
          <textarea
            id={id}
            value={description}
            rows={3}
            maxLength={5000}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full resize-y rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-[15px] text-fg outline-none transition placeholder:text-subtle focus:border-accent focus:ring-4 focus:ring-accent-soft"
          />
        )}
      </Field>
      {save.error && <Notice tone="danger">{errorMessage(t, save.error)}</Notice>}
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={save.isPending} disabled={!newDate && newText === undefined && !newPlace}>
        {t("common.save")}
      </Button>
    </form>
  );
}

/** "48.137, 11.575" typed or pasted from a map. */
function coordinates(s: string): Place | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(s);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { name: `${lat}, ${lon}`, region: "", lat, lon } : null;
}

function PlaceField({ value, current, onChange }: { value: Place | null; current: string | null; onChange: (p: Place | null) => void }) {
  const { t } = useT();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const h = window.setTimeout(() => setQ(text.trim()), 250);
    return () => window.clearTimeout(h);
  }, [text]);
  const point = coordinates(q);
  const res = useQuery({
    queryKey: ["photo-places", q],
    queryFn: () => api<Place[]>(`/photos/details/places?q=${encodeURIComponent(q)}`),
    enabled: q.length >= 2 && !point,
    staleTime: Infinity,
  });
  const hits = point ? [point] : (res.data ?? []);

  if (value)
    return (
      <Field label={t("photos.edit.place")}>
        {() => (
          <div className="flex h-11 items-center gap-2 rounded-xl border border-accent bg-accent-soft px-3.5 text-[15px]">
            <MapPin className="size-4 shrink-0 text-accent" />
            <span className="min-w-0 flex-1 truncate font-medium">{[value.name, value.region].filter(Boolean).join(", ")}</span>
            <button type="button" onClick={() => (onChange(null), setText(""))} aria-label={t("common.cancel")} className="rounded-full p-1 text-muted hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
        )}
      </Field>
    );
  return (
    <Field label={t("photos.edit.place")} hint={current ? t("photos.edit.placeNow", { place: current }) : undefined}>
      {(id) => (
        <div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-3.5 left-3.5 size-4 text-subtle" />
            <Input
              id={id}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Enter picks the first hit instead of saving the form.
                if (e.key !== "Enter" || !text.trim()) return;
                e.preventDefault();
                if (hits[0]) onChange(hits[0]);
              }}
              placeholder={t("photos.edit.placeSearch")}
              className="pl-10"
              autoComplete="off"
            />
            {res.isFetching && <Spinner className="absolute top-3.5 right-3.5 size-4" />}
          </div>
          {q.length >= 2 && (hits.length > 0 || res.isSuccess || res.isError) && (
            <div className="mt-1.5 max-h-44 overflow-y-auto rounded-xl border border-line">
              {hits.map((p, i) => (
                <button
                  key={`${p.lat},${p.lon}`}
                  type="button"
                  onClick={() => onChange(p)}
                  className={cn("flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-surface-2", i > 0 && "border-t border-line")}
                >
                  <MapPin className="size-4 shrink-0 text-subtle" />
                  <span className="min-w-0">
                    <span className="block truncate text-[14.5px] font-medium">{p.name}</span>
                    {p.region && <span className="block truncate text-[12px] text-subtle">{p.region}</span>}
                  </span>
                </button>
              ))}
              {!hits.length && <p className="px-3.5 py-2.5 text-[13.5px] text-muted">{res.isError ? errorMessage(t, res.error) : t("photos.edit.placeNone")}</p>}
            </div>
          )}
        </div>
      )}
    </Field>
  );
}

/** What to do with a photo from its details: change them (`onEdit`, own photos only), or find similar photos. `dark`: on the viewer's black panel. */
export function DetailsActions({ id, onEdit, dark }: { id: string; onEdit?: () => void; dark?: boolean }) {
  const { t } = useT();
  const look = cn(
    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-semibold transition",
    dark ? "border-white/15 text-white/85 hover:bg-white/10" : "border-line text-muted hover:bg-surface-2 hover:text-fg",
  );
  return (
    <div className="flex flex-wrap gap-2">
      {onEdit && (
        <button type="button" onClick={onEdit} className={look}>
          <PencilLine className="size-3.5" />
          {t("photos.edit.button")}
        </button>
      )}
      <Link to={`/photos/similar/${id}`} className={look}>
        <Images className="size-3.5" />
        {t("find.similar")}
      </Link>
    </div>
  );
}
