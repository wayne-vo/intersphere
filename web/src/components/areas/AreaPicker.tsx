import { Link } from "react-router";
import { ArchiveRestore } from "lucide-react";
import { isLight, useAreas, type Area } from "@/lib/areas";
import { useT } from "@/lib/i18n";
import { Modal, Notice, Spinner } from "@/components/ui";

/** "Ablegen in …": pick the area a Nextcloud file is filed into. */
export function AreaPicker({ name, onPick, onClose }: { name: string; onPick: (a: Area) => void; onClose: () => void }) {
  const { t } = useT();
  const areas = useAreas();
  const targets = (areas.data ?? []).filter((a) => a.paperlessTag);
  return (
    <Modal open onClose={onClose} title={t("areas.fileInto")}>
      <div className="space-y-4">
        <p className="truncate text-[14px] font-semibold">{name}</p>
        {areas.isLoading ? (
          <Spinner />
        ) : targets.length === 0 ? (
          <Notice tone="info">
            {t("areas.fileNoAreas")}{" "}
            <Link to="/areas" onClick={onClose} className="font-semibold text-accent">
              {t("areas.manage")}
            </Link>
          </Notice>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {targets.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  onPick(a);
                  onClose();
                }}
                className="truncate rounded-2xl px-3.5 py-3 text-left text-[14.5px] font-semibold shadow-card transition hover:brightness-110 active:scale-[0.98]"
                style={{ background: a.color, color: isLight(a.color) ? "#14121f" : "#fff" }}
              >
                {a.name}
              </button>
            ))}
          </div>
        )}
        <p className="flex gap-2 text-[12.5px] leading-snug text-subtle">
          <ArchiveRestore className="mt-px size-4 shrink-0" />
          {t("areas.fileHint")}
        </p>
      </div>
    </Modal>
  );
}
