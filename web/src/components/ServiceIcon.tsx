import { Cloud, FileText, Image, PenLine } from "lucide-react";
import { cn } from "./ui";

export type ServiceKey = "nextcloud" | "paperless" | "immich" | "office";

export const serviceColor: Record<ServiceKey, string> = {
  nextcloud: "var(--svc-nextcloud)",
  paperless: "var(--svc-paperless)",
  immich: "var(--svc-immich)",
  office: "var(--svc-office)",
};

const icons = { nextcloud: Cloud, paperless: FileText, immich: Image, office: PenLine };

/** Neutral glyphs in service colours – Intersphere does not use the services' trademarks. */
export function ServiceIcon({ service, size = "md", className }: { service: ServiceKey; size?: "sm" | "md" | "lg"; className?: string }) {
  const Icon = icons[service];
  const box = { sm: "size-8 rounded-[10px]", md: "size-10 rounded-xl", lg: "size-12 rounded-2xl" }[size];
  const glyph = { sm: "size-4", md: "size-5", lg: "size-6" }[size];
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center text-white", box, className)}
      style={{
        background: `linear-gradient(140deg, color-mix(in oklab, ${serviceColor[service]} 82%, white), ${serviceColor[service]})`,
        boxShadow: `0 8px 20px -10px ${serviceColor[service]}`,
      }}
    >
      <Icon className={glyph} strokeWidth={2.2} />
    </span>
  );
}
