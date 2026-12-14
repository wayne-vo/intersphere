import { Link } from "react-router";
import { tileStyle, type Area } from "@/lib/areas";
import { cn } from "@/components/ui";

/** The big coloured tile with a frosted label, as on the Today page. */
export function AreaTile({ area, subtitle, className }: { area: Pick<Area, "id" | "name" | "color">; subtitle?: string; className?: string }) {
  const style = tileStyle(area.color);
  const light = style.color !== "#ffffff";
  return (
    <Link
      to={`/areas/${area.id}`}
      style={style}
      className={cn(
        "group relative flex aspect-[4/3] flex-col justify-end overflow-hidden rounded-[26px] p-2.5 shadow-card transition hover:-translate-y-0.5 active:scale-[0.98] sm:aspect-[16/11]",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn("pointer-events-none absolute -top-[30%] -right-[18%] aspect-square w-[78%] rounded-full border-[14px]", light ? "border-black/[0.06]" : "border-white/[0.09]")}
      />
      <span
        className={cn(
          "relative block rounded-[18px] border px-3.5 py-2.5 backdrop-blur-md",
          light ? "border-black/10 bg-white/35" : "border-white/25 bg-white/15",
        )}
      >
        <span className="block truncate text-[15.5px] font-bold tracking-tight [text-shadow:0_1px_8px_rgba(0,0,0,0.12)]">{area.name}</span>
        <span className={cn("line-clamp-2 block text-[12px] leading-snug font-medium", light ? "text-black/60" : "text-white/80")}>{subtitle || " "}</span>
      </span>
    </Link>
  );
}
