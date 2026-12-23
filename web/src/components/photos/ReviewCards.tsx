import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { ChevronRight, Play } from "lucide-react";
import { unlockSound } from "@/lib/film/sound";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { reviewsOfTheDay, tripDates, tripTitle, useReviews, type PersonReview, type TripReview } from "@/lib/photoReviews";
import { placeholderUrl, thumb } from "@/lib/photos";
import { enterFullscreen } from "@/components/photos/Slideshow";
import { Section, cn } from "@/components/ui";

/** `film`: the whole card plays the film (otherwise only its button does); the review itself is behind it. */
function Card({ to, cover, thumbhash, title, lines, className, film }: { film?: boolean; to: string; cover: string | null; thumbhash: string | null; title: string; lines: ReactNode[]; className?: string }) {
  const { t } = useT();
  const navigate = useNavigate();
  const start = () => {
    unlockSound();
    enterFullscreen();
    void navigate(`${to}?film=1`);
  };
  return (
    <div className={cn("group relative min-w-0", className)}>
      <Link
        to={film ? `${to}?film=1` : to}
        className="block"
        onClick={(e) => {
          if (!film || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          start();
        }}
      >
        <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-surface-2 bg-cover shadow-card" style={{ backgroundImage: `url(${placeholderUrl(thumbhash) ?? ""})` }}>
          {cover && <img src={thumb(cover, "preview")} alt="" loading="lazy" className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" />}
        </div>
        <div className="mt-2 truncate text-[14.5px] font-semibold">{title}</div>
        {lines.map((l, i) => (
          <div key={i} className="truncate text-[12.5px] text-subtle">
            {l}
          </div>
        ))}
      </Link>
      {/* Same size as the cover, so that the button sits in its corner. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex aspect-[4/3] items-end justify-end p-2">
        <button
          onClick={start}
          aria-label={`${t("film.play")}: ${title}`}
          title={t("film.play")}
          className="pointer-events-auto flex size-10 items-center justify-center rounded-full bg-black/55 text-white transition hover:bg-black/75 active:scale-95"
        >
          <Play className="ml-0.5 size-4.5 fill-current" />
        </button>
      </div>
    </div>
  );
}

export function TripCard({ trip, className, film }: { trip: TripReview; className?: string; film?: boolean }) {
  const { t, locale } = useT();
  return (
    <Card
      to={`/photos/reviews/trips/${trip.id}`}
      cover={trip.cover}
      thumbhash={trip.thumbhash}
      title={tripTitle(trip, locale) || t("reviews.trip")}
      lines={[tripDates(trip, locale), t("reviews.count", { n: formatNumber(trip.count, locale) })]}
      className={className}
      film={film}
    />
  );
}

export function PersonCard({ person, className, film }: { person: PersonReview; className?: string; film?: boolean }) {
  const { t, locale } = useT();
  return (
    <Card
      to={`/photos/reviews/people/${person.id}`}
      cover={person.cover}
      thumbhash={person.thumbhash}
      title={person.name}
      lines={[personYears(person, t), t("reviews.count", { n: formatNumber(person.count, locale) })]}
      className={className}
      film={film}
    />
  );
}

export const personYears = (p: { from: number; to: number }, t: ReturnType<typeof useT>["t"]) => (p.from === p.to ? String(p.from) : t("reviews.years", { from: p.from, to: p.to }));

/** One row of reviews on the start page, others every day; a card plays its film. Nothing while there are none (yet). */
export function TodayReviews() {
  const { t } = useT();
  const res = useReviews();
  const { trips, people } = reviewsOfTheDay(res.data ?? { trips: [], people: [] });
  if (!trips.length && !people.length) return null;
  const card = "w-56 shrink-0 sm:w-64";
  return (
    <Section
      title={t("reviews.title")}
      action={
        <Link to="/photos?tab=reviews" className="flex items-center gap-0.5 text-[14px] font-semibold text-accent">
          {t("reviews.showAll")}
          <ChevronRight className="size-4" />
        </Link>
      }
    >
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {trips.map((trip) => (
          <TripCard key={trip.id} trip={trip} className={card} film />
        ))}
        {people.map((person) => (
          <PersonCard key={person.id} person={person} className={card} film />
        ))}
      </div>
    </Section>
  );
}
