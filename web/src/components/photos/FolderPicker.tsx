import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Folder, FolderPlus, Home } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { foldersKey, useFolderTree, type FolderNode } from "@/lib/photos";
import { Button, Input, Modal, Notice, Spinner, cn } from "@/components/ui";

/** Folders in tree order with their depth (children sorted by name, like the folder pages). */
export function flattenTree(nodes: FolderNode[]) {
  const kids = new Map<string | null, FolderNode[]>();
  for (const n of nodes) {
    const list = kids.get(n.parentId) ?? [];
    list.push(n);
    kids.set(n.parentId, list);
  }
  for (const list of kids.values()) list.sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true, sensitivity: "base" }));
  const out: { node: FolderNode; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const n of kids.get(parent) ?? []) {
      out.push({ node: n, depth });
      walk(n.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export const validFolderName = (s: string) => s.trim().length > 0 && !/[/\\]/.test(s);

/**
 * A list of all photo folders to pick one from. `exclude` hides a folder and everything below it
 * (moving a folder into itself), `top` offers the top level as a target.
 */
export function FolderList({
  onPick,
  exclude,
  top,
  topLabel,
  busyId,
}: {
  onPick: (id: string | null) => void;
  exclude?: string;
  top?: boolean;
  /** Label of the "no folder" entry (default: top level). */
  topLabel?: string;
  busyId?: string | null;
}) {
  const { t } = useT();
  const tree = useFolderTree();
  const [filter, setFilter] = useState("");
  const rows = useMemo(() => {
    const flat = flattenTree(tree.data ?? []);
    let list = flat;
    if (exclude) {
      const ex = flat.find((r) => r.node.id === exclude);
      list = flat.filter((r) => !ex || (r.node.id !== exclude && !r.node.path.startsWith(ex.node.path + "/")));
    }
    const f = filter.trim().toLowerCase();
    return f ? list.filter((r) => r.node.path.toLowerCase().includes(f)).map((r) => ({ ...r, depth: 0 })) : list;
  }, [tree.data, exclude, filter]);
  const f = filter.trim();

  if (tree.isLoading) return <Spinner />;
  if (tree.isError) return <Notice tone="danger">{errorMessage(t, tree.error)}</Notice>;
  return (
    <>
      {(tree.data?.length ?? 0) > 8 && <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("photos.filterFolders")} className="mb-2" />}
      <div className="-mx-2 max-h-[45vh] overflow-y-auto">
        {top && !f && (
          <button onClick={() => onPick(null)} className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left text-[14.5px] font-semibold hover:bg-surface-2">
            <Home className="size-[18px] shrink-0 text-muted" />
            {topLabel ?? t("photos.topLevel")}
          </button>
        )}
        {rows.map(({ node, depth }) => (
          <button
            key={node.id}
            disabled={!!busyId}
            onClick={() => onPick(node.id)}
            style={{ paddingLeft: 8 + depth * 18 }}
            className="flex w-full items-center gap-2.5 rounded-xl py-2 pr-2 text-left hover:bg-surface-2 disabled:opacity-50"
          >
            <Folder className="size-[18px] shrink-0 text-[var(--svc-immich)]" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14.5px] font-medium">{node.name}</span>
              {f && node.path !== node.name && <span className="block truncate text-[12px] text-subtle">{node.path}</span>}
            </span>
            {busyId === node.id && <Spinner className="size-4" />}
          </button>
        ))}
      </div>
    </>
  );
}

/** "In Ordner verschieben": moves the selected photos into a folder (out of any other), or into a new top-level folder. */
export function AddToFolderDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const [name, setName] = useState("");
  const add = useMutation({
    mutationFn: (folderId: string) => api(`/photos/folders/${folderId}/assets`, { method: "PUT", body: { ids } }),
    onSuccess: () => (onDone(), onClose()),
  });
  const create = useMutation({
    mutationFn: () => api("/photos/folders", { body: { name: name.trim(), parentId: null, assetIds: ids } }),
    onSuccess: () => (onDone(), onClose()),
  });
  const bad = name.trim() !== "" && !validFolderName(name);
  return (
    <Modal open onClose={onClose} title={t("photos.toFolder")}>
      <form
        className="mb-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (validFolderName(name)) create.mutate();
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("photos.folderName")} />
        <Button type="submit" variant="primary" className="shrink-0 whitespace-nowrap" icon={<FolderPlus className="size-4" />} loading={create.isPending} disabled={!validFolderName(name)}>
          {t("photos.newFolder")}
        </Button>
      </form>
      {bad && <p className="mb-3 text-[13px] text-danger">{t("photos.folderNameSlash")}</p>}
      {(add.error || create.error) && <Notice tone="danger">{errorMessage(t, add.error ?? create.error)}</Notice>}
      <FolderList onPick={(id) => id && add.mutate(id)} busyId={add.isPending ? add.variables : null} />
    </Modal>
  );
}

export function FolderNameForm({ initial = "", submit, busy, error, label }: { initial?: string; submit: (name: string) => void; busy: boolean; error: unknown; label: string }) {
  const { t } = useT();
  const [value, setValue] = useState(initial);
  const bad = value.trim() !== "" && !validFolderName(value);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (validFolderName(value)) submit(value.trim());
      }}
    >
      <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("photos.folderName")} autoFocus />
      {bad && <p className={cn("text-[13px] text-danger")}>{t("photos.folderNameSlash")}</p>}
      {!!error && <Notice tone="danger">{errorMessage(t, error)}</Notice>}
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={!validFolderName(value)}>
        {label}
      </Button>
    </form>
  );
}

/**
 * Which folder a new album goes into: shows the choice as a path, opens the folder list to change it, and can
 * create a new folder right there (inside the chosen one). `null` = no folder.
 */
export function AlbumFolderField({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const tree = useFolderTree();
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  const chosen = tree.data?.find((f) => f.id === value) ?? null;
  const create = useMutation({
    mutationFn: (name: string) => api<{ id: string }>("/photos/folders", { body: { name, parentId: value } }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: foldersKey });
      onChange(res.id);
      setNewName(null);
      setOpen(false);
    },
  });
  return (
    <div className="rounded-2xl border border-line">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <Folder className="size-[18px] shrink-0 text-[var(--svc-immich)]" />
        <span className="min-w-0 flex-1">
          <span className="block text-[12px] text-subtle">{t("photos.albumFolder")}</span>
          <span className="block truncate text-[14.5px] font-semibold">{chosen ? chosen.path.split("/").join(" › ") : t("photos.albumNoFolderPick")}</span>
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={() => (setOpen(!open), setNewName(null))}>
          {open ? t("common.done") : t("photos.change")}
        </Button>
      </div>
      {open && (
        <div className="border-t border-line px-3 pt-2 pb-3">
          {newName === null ? (
            <button
              type="button"
              onClick={() => (create.reset(), setNewName(""))}
              className="mb-1 flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left text-[14px] font-semibold text-accent hover:bg-surface-2"
            >
              <FolderPlus className="size-[18px] shrink-0" />
              {chosen ? t("photos.newFolderIn", { name: chosen.name }) : t("photos.newFolder")}
            </button>
          ) : (
            <div className="mb-2 flex gap-2">
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t("photos.folderName")}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (validFolderName(newName)) create.mutate(newName.trim());
                  }
                }}
              />
              <Button type="button" variant="primary" className="shrink-0" loading={create.isPending} disabled={!validFolderName(newName)} onClick={() => create.mutate(newName.trim())}>
                {t("photos.create")}
              </Button>
            </div>
          )}
          {create.error && <Notice tone="danger">{errorMessage(t, create.error)}</Notice>}
          <FolderList top topLabel={t("photos.albumNoFolderPick")} onPick={(id) => (onChange(id), setOpen(false))} />
        </div>
      )}
    </div>
  );
}
