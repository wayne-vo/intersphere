import { Link } from "react-router";
import { ArrowDown, ArrowUp, ChevronRight, Folder, HardDrive, Images, LayoutGrid, PencilLine, PinOff, User } from "lucide-react";
import { useDrives } from "@/lib/files";
import { useT } from "@/lib/i18n";
import { shortcutRoute, useShortcuts, type Shortcut } from "@/lib/sidebar";
import { Card, PageHeader, cn } from "@/components/ui";
import { driveColor } from "./Drives";

function KindIcon({ s }: { s: Shortcut }) {
  const Icon = s.kind === "area" ? LayoutGrid : s.kind === "album" ? Images : s.kind === "person" ? User : Folder;
  return (
    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
      <Icon className="size-4" strokeWidth={2.2} />
    </span>
  );
}

export function SidebarSettingsPage() {
  const { t } = useT();
  const shortcuts = useShortcuts();
  const drives = useDrives();
  const list = shortcuts.list;
  const where = (s: Shortcut) => {
    if (s.kind !== "folder") return t(`sidebar.kind.${s.kind}`);
    const drive = s.drive ? drives.data?.find((d) => d.id === s.drive)?.name ?? "?" : t("nav.files");
    return `${drive} · ${s.target}`;
  };
  return (
    <div>
      <PageHeader title={t("sidebar.title")} subtitle={t("sidebar.subtitle")} />
      {list.length === 0 ? (
        <Card className="px-6 py-10 text-center text-[14.5px] text-muted">{t("sidebar.none")}</Card>
      ) : (
        <Card className="overflow-hidden">
          {list.map((s, i) => (
            <div key={s.id} className={cn("flex items-center gap-3 px-3 py-2.5", i > 0 && "border-t border-line")}>
              <KindIcon s={s} />
              <Link to={shortcutRoute(s)} className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-semibold">{s.label}</div>
                <div className="truncate text-[12.5px] text-subtle">{where(s)}</div>
              </Link>
              <button
                className="rounded-lg p-2 text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-30"
                disabled={i === 0}
                onClick={() => shortcuts.move(s.id, i - 1)}
                aria-label={t("sidebar.up")}
              >
                <ArrowUp className="size-4" />
              </button>
              <button
                className="rounded-lg p-2 text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-30"
                disabled={i === list.length - 1}
                onClick={() => shortcuts.move(s.id, i + 2)}
                aria-label={t("sidebar.down")}
              >
                <ArrowDown className="size-4" />
              </button>
              <button
                className="rounded-lg p-2 text-subtle hover:bg-surface-2 hover:text-fg"
                onClick={() => {
                  const label = prompt(t("sidebar.renamePrompt"), s.label);
                  if (label !== null) shortcuts.rename(s.id, label);
                }}
                aria-label={t("files.rename")}
              >
                <PencilLine className="size-4" />
              </button>
              <button className="rounded-lg p-2 text-subtle hover:bg-danger-soft hover:text-danger" onClick={() => shortcuts.remove(s.id)} aria-label={t("sidebar.unpin")}>
                <PinOff className="size-4" />
              </button>
            </div>
          ))}
        </Card>
      )}
      <div className="mt-5 space-y-2 rounded-3xl bg-surface-2 p-4 text-[13.5px] leading-relaxed text-muted">
        <p className="font-semibold text-fg">{t("sidebar.howTitle")}</p>
        <p>{t("sidebar.howDrag")}</p>
        <p>{t("sidebar.howMenu")}</p>
        <p>{t("sidebar.howMove")}</p>
      </div>
    </div>
  );
}

/** On phones there is no sidebar: the "Mehr" menu lists the pinned places and drives instead. */
export function MobilePlaces() {
  const { t } = useT();
  const shortcuts = useShortcuts();
  const drives = useDrives();
  const rows = [
    ...shortcuts.list.map((s) => ({ key: s.id, to: shortcutRoute(s), label: s.label, icon: <KindIcon s={s} /> })),
    ...(drives.data ?? []).map((d) => ({
      key: d.id,
      to: `/drives/${d.id}`,
      label: d.name,
      icon: (
        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-white" style={{ background: driveColor(d.kind) }}>
          <HardDrive className="size-4" strokeWidth={2.2} />
        </span>
      ),
    })),
  ];
  if (!rows.length) return null;
  return (
    <div>
      <div className="mb-2 px-3 text-[12px] font-bold tracking-[0.1em] text-subtle uppercase">{t("sidebar.places")}</div>
      <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
        {rows.map((r, i) => (
          <Link key={r.key} to={r.to} className={cn("flex h-14 items-center gap-3 px-4", i > 0 && "border-t border-line")}>
            {r.icon}
            <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{r.label}</span>
            <ChevronRight className="size-4 text-subtle" />
          </Link>
        ))}
      </div>
    </div>
  );
}
