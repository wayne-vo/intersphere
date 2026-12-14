import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, FolderClosed, Image, Pencil, Plus, Sparkles, Tag, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { areasKey, useAreas, type Area } from "@/lib/areas";
import { errorMessage, useT } from "@/lib/i18n";
import { usePaperlessMeta } from "@/lib/paperless";
import { AreaEditor, AreaSuggestions } from "@/components/areas/AreaDialogs";
import { Button, Card, Notice, PageHeader, Spinner } from "@/components/ui";

/** Manage areas: order, edit, delete, add, suggestions. */
export function AreasPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const areas = useAreas();
  const meta = usePaperlessMeta();
  const [editing, setEditing] = useState<Area | "new" | null>(null);
  const [suggest, setSuggest] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = areas.data ?? [];

  async function move(i: number, dir: -1 | 1) {
    const ids = list.map((a) => a.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    qc.setQueryData<Area[]>(areasKey, ids.map((id) => list.find((a) => a.id === id)!));
    try {
      await api("/areas/order", { method: "PUT", body: { ids } });
    } catch (err) {
      setError(errorMessage(t, err));
    }
    void qc.invalidateQueries({ queryKey: areasKey });
  }

  async function remove(a: Area) {
    if (!confirm(t("areas.deleteConfirm", { name: a.name }))) return;
    try {
      await api(`/areas/${a.id}`, { method: "DELETE" });
    } catch (err) {
      setError(errorMessage(t, err));
    }
    void qc.invalidateQueries({ queryKey: areasKey });
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t("today.areas")} subtitle={t("areas.manageIntro")} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>
          {t("areas.new")}
        </Button>
        <Button icon={<Sparkles className="size-4" />} onClick={() => setSuggest(true)}>
          {t("areas.suggest")}
        </Button>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      {areas.isLoading ? (
        <Spinner />
      ) : list.length === 0 ? (
        <Notice tone="info">{t("areas.noneYet")}</Notice>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {list.map((a, i) => {
              const tag = a.paperlessTag ? meta.data?.tags.find((x) => x.id === a.paperlessTag) : undefined;
              return (
                <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="size-9 shrink-0 rounded-xl" style={{ background: a.color }} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14.5px] font-semibold">{a.name}</div>
                    <div className="flex flex-wrap gap-x-2.5 text-[12px] text-subtle">
                      {a.paperlessTag && (
                        <span className="inline-flex items-center gap-1">
                          <Tag className="size-3" />
                          {tag?.name ?? `#${a.paperlessTag}`}
                        </span>
                      )}
                      {a.ncPath && (
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <FolderClosed className="size-3" />
                          <span className="truncate">{a.ncPath}</span>
                        </span>
                      )}
                      {a.immichAlbum && (
                        <span className="inline-flex items-center gap-1">
                          <Image className="size-3" />
                          {t("areas.album")}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center">
                    <IconButton label={t("areas.up")} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp className="size-4" />
                    </IconButton>
                    <IconButton label={t("areas.down")} disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown className="size-4" />
                    </IconButton>
                    <IconButton label={t("areas.edit")} onClick={() => setEditing(a)}>
                      <Pencil className="size-4" />
                    </IconButton>
                    <IconButton label={t("common.delete")} onClick={() => remove(a)} danger>
                      <Trash2 className="size-4" />
                    </IconButton>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {editing && <AreaEditor area={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
      {suggest && <AreaSuggestions onClose={() => setSuggest(false)} />}
    </div>
  );
}

function IconButton({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`rounded-lg p-2 transition disabled:opacity-25 ${danger ? "text-danger hover:bg-danger-soft" : "text-muted hover:bg-surface-2 hover:text-fg"}`}
    >
      {children}
    </button>
  );
}
