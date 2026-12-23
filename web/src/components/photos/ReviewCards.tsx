import type { ReactNode } from "react";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { reviewsOfTheDay, tripDates, tripTitle, useReviews, type PersonReview, type TripReview } from "@/lib/photoReviews";
import { placeholderUrl, thumb } from "@/lib/photos";
import { Section, cn } from "@/components/ui";

function Card({ to, cover, thumbhash, title, lines, className }: { to: string; cover: string | null; thumbhash: string | null; title: string; lines: ReactNode[]; className?: string }) {
  return (
    <Link to={to} className={cn("group block min-w-0", className)}>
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
  );
}

export function TripCard({ trip, className }: { trip: TripReview; className?: string }) {
  const { t, locale } = useT();
  return (
    <Card
      to={`/photos/reviews/trips/${trip.id}`}
      cover={trip.cover}
      thumbhash={trip.thumbhash}
      title={tripTitle(trip, locale) || t("reviews.trip")}
      lines={[tripDates(trip, locale), t("reviews.count", { n: formatNumber(trip.count, locale) })]}
      className={className}
    />
  );
}

export function PersonCard({ person, className }: { person: PersonReview; className?: string }) {
  const { t, locale } = useT();
  return (
    <Card
      to={`/photos/reviews/people/${person.id}`}
      cover={person.cover}
      thumbhash={person.thumbhash}
      title={person.name}
      lines={[personYears(person, t), t("reviews.count", { n: formatNumber(person.count, locale) })]}
      className={className}
    />
  );
}

export const personYears = (p: { from: number; to: number }, t: ReturnType<typeof useT>["t"]) => (p.from === p.to ? String(p.from) : t("reviews.years", { from: p.from, to: p.to }));

/** A few reviews on the start page, others every day. Nothing while there are none (yet). */
export function TodayReviews() {
  const { t } = useT();
  const res = useReviews();
  const { trips, person } = reviewsOfTheDay(res.data ?? { trips: [], people: [] });
  if (!trips.length && !person) return null;
  const card = "w-56 shrink-0 sm:w-64";
  return (
    <Section
      title={t("reviews.title")}
      action={
        <Link to="/photos/reviews" className="flex items-center gap-0.5 text-[14px] font-semibold text-accent">
          {t("reviews.showAll")}
          <ChevronRight className="size-4" />
        </Link>
      }
    >
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {trips.map((trip) => (
          <TripCard key={trip.id} trip={trip} className={card} />
        ))}
        {person && <PersonCard person={person} className={card} />}
      </div>
    </Section>
  );
}
