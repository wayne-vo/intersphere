import { useCallback } from "react";
import { folderRoute } from "./files";
import { usePref } from "./prefs";

/** A pinned place in the sidebar, like the favourites in the macOS Finder. */
export interface Shortcut {
  id: string;
  kind: "folder" | "area" | "album" | "person" | "photoFolder";
  /** Folder path, or the id of the area/album/person. */
  target: string;
  /** Folders on an external drive. */
  drive?: string;
  label: string;
}

const newId = () => (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

export type ShortcutSpec = Omit<Shortcut, "id">;

export function shortcutRoute(s: Pick<Shortcut, "kind" | "target" | "drive">) {
  switch (s.kind) {
    case "folder":
      return folderRoute(s.target, s.drive);
    case "area":
      return `/areas/${s.target}`;
    case "album":
      return `/photos/albums/${s.target}`;
    case "person":
      return `/photos/people/${s.target}`;
    case "photoFolder":
      return `/photos/folders/${s.target}`;
  }
}

const same = (a: Pick<Shortcut, "kind" | "target" | "drive">, b: Pick<Shortcut, "kind" | "target" | "drive">) =>
  a.kind === b.kind && a.target === b.target && (a.drive ?? "") === (b.drive ?? "");

export function useShortcuts() {
  const [raw, setRaw, loaded] = usePref<Shortcut[]>("sidebar", []);
  const list = Array.isArray(raw) ? raw.filter((s) => s && typeof s.id === "string" && typeof s.target === "string") : [];

  const save = useCallback((next: Shortcut[]) => setRaw(next.slice(0, 50)), [setRaw]);

  return {
    list,
    loaded,
    find: (spec: Pick<Shortcut, "kind" | "target" | "drive">) => list.find((s) => same(s, spec)),
    /** Adds at the end, or at `index`. Already pinned places are left alone. */
    add: (specs: ShortcutSpec[], index?: number) => {
      const fresh = specs.filter((sp) => !list.some((s) => same(s, sp))).map((sp) => ({ ...sp, id: newId() }));
      if (!fresh.length) return;
      const next = [...list];
      next.splice(index ?? next.length, 0, ...fresh);
      save(next);
    },
    remove: (id: string) => save(list.filter((s) => s.id !== id)),
    rename: (id: string, label: string) => save(list.map((s) => (s.id === id ? { ...s, label: label.trim() || s.label } : s))),
    /** Moves a shortcut to a new position (index in the list before removal). */
    move: (id: string, to: number) => {
      const from = list.findIndex((s) => s.id === id);
      if (from < 0) return;
      const next = [...list];
      const [item] = next.splice(from, 1);
      next.splice(to > from ? to - 1 : to, 0, item);
      save(next);
    },
    toggle: (spec: ShortcutSpec) => {
      const hit = list.find((s) => same(s, spec));
      if (hit) save(list.filter((s) => s.id !== hit.id));
      else save([...list, { ...spec, id: newId() }]);
    },
    /** Keeps pinned folders pointing to the right place after a rename or move. */
    followMove: (from: string, to: string, drive?: string) => {
      let changed = false;
      const next = list.map((s) => {
        if (s.kind !== "folder" || (s.drive ?? "") !== (drive ?? "")) return s;
        if (s.target === from || s.target.startsWith(from + "/")) {
          changed = true;
          const target = to + s.target.slice(from.length);
          return { ...s, target, label: s.target === from && s.label === from.split("/").pop() ? to.split("/").pop() || s.label : s.label };
        }
        return s;
      });
      if (changed) save(next);
    },
  };
}
