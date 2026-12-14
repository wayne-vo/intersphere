import { Pin, PinOff } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useShortcuts, type ShortcutSpec } from "@/lib/sidebar";
import { cn } from "./ui";

/** Pins a place to the sidebar (or removes it again). */
export function PinButton({ spec, className }: { spec: ShortcutSpec; className?: string }) {
  const { t } = useT();
  const shortcuts = useShortcuts();
  const pinned = shortcuts.find(spec);
  const label = pinned ? t("sidebar.unpin") : t("sidebar.pin");
  return (
    <button
      onClick={() => (pinned ? shortcuts.remove(pinned.id) : shortcuts.add([spec]))}
      className={cn("shrink-0 rounded-xl p-2 transition hover:bg-surface-2", pinned ? "text-accent" : "text-subtle hover:text-fg", className)}
      title={label}
      aria-label={label}
    >
      {pinned ? <PinOff className="size-5" /> : <Pin className="size-5" />}
    </button>
  );
}
