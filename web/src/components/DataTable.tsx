import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, Columns3 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { usePref } from "@/lib/prefs";
import { cn } from "@/components/ui";

/**
 * Shared desktop table: column definitions, sortable header and a column picker.
 * Which columns are shown, and in which order, is remembered per table in the browser.
 */

export interface Column<T> {
  id: string;
  label: string;
  /** CSS grid track, e.g. "minmax(0,1fr)" or "8rem". */
  width: string;
  align?: "right";
  render: (row: T) => ReactNode;
  /** Sort key passed to onSort; columns without it are not sortable. */
  sort?: string;
  /** Always visible (the name column). */
  required?: boolean;
  /** Shown until the user changes the columns. */
  defaultVisible?: boolean;
}

interface Stored {
  id: string;
  visible: boolean;
}

function load(key: string): Stored[] | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Stored[]) : null;
  } catch {
    return null;
  }
}

export function useTableColumns<T>(tableId: string, defs: Column<T>[], opts: { select?: boolean; actions?: boolean } = {}) {
  const localKey = `intersphere.columns.${tableId}`;
  // Stored in the account (same columns on every device); older choices from this browser still count.
  const [all, setAll] = usePref<Record<string, Stored[]>>("columns", {});
  const stored = all[tableId] ?? load(localKey);
  const setStored = (next: Stored[] | null) => {
    const copy = { ...all };
    if (next) copy[tableId] = next;
    else delete copy[tableId];
    setAll(copy);
  };

  // Merge the stored choice with the current definitions (new columns appear at their default place).
  const config = useMemo<Stored[]>(() => {
    const base = defs.map((d) => ({ id: d.id, visible: d.required || d.defaultVisible !== false }));
    if (!stored) return base;
    const known = stored.filter((s) => defs.some((d) => d.id === s.id));
    for (const b of base) if (!known.some((k) => k.id === b.id)) known.push(b);
    return known.map((k) => ({ ...k, visible: k.visible || !!defs.find((d) => d.id === k.id)?.required }));
  }, [defs, stored]);

  const save = (next: Stored[] | null) => {
    setStored(next);
    try {
      localStorage.removeItem(localKey);
    } catch {
      /* private mode */
    }
  };

  const cols = config.filter((c) => c.visible).map((c) => defs.find((d) => d.id === c.id)!);
  const template = [opts.select ? "2.75rem" : "0.75rem", ...cols.map((c) => c.width), "2.75rem"].join(" ");
  return { cols, template, config, defs, setConfig: save };
}

export type TableColumns<T> = ReturnType<typeof useTableColumns<T>>;

export function TableHead<T>({
  table,
  sort,
  selectAll,
}: {
  table: TableColumns<T>;
  sort?: { key: string; dir: 1 | -1; onSort: (key: string) => void };
  selectAll?: ReactNode;
}) {
  return (
    <div className="grid h-11 items-center border-b border-line bg-surface-2/60 pr-1" style={{ gridTemplateColumns: table.template }}>
      <div className="flex justify-center">{selectAll}</div>
      {table.cols.map((c) => {
        const active = !!c.sort && sort?.key === c.sort;
        return (
          <div key={c.id} className={cn("min-w-0 pr-3", c.align === "right" && "flex justify-end")}>
            {c.sort && sort ? (
              <button
                onClick={() => sort.onSort(c.sort!)}
                className={cn("flex items-center gap-1 truncate text-[12.5px] font-semibold text-subtle hover:text-fg", active && "text-fg")}
              >
                {c.label}
                {active && (sort.dir === 1 ? <ArrowUp className="size-3.5 shrink-0" /> : <ArrowDown className="size-3.5 shrink-0" />)}
              </button>
            ) : (
              <span className="truncate text-[12.5px] font-semibold text-subtle">{c.label}</span>
            )}
          </div>
        );
      })}
      <div className="flex justify-end">
        <ColumnPicker table={table} />
      </div>
    </div>
  );
}

export function TableCells<T>({ table, row }: { table: TableColumns<T>; row: T }) {
  return (
    <>
      {table.cols.map((c) => (
        <div key={c.id} className={cn("min-w-0 pr-3 text-[13px] text-muted", c.align === "right" && "text-right tabular-nums")}>
          {c.render(row)}
        </div>
      ))}
    </>
  );
}

/** "–" for cells without a value, so empty columns still read as a table. */
export const dash = <span className="text-subtle">–</span>;

// ---- Column picker -----------------------------------------------------------------------

function ColumnPicker<T>({ table }: { table: TableColumns<T> }) {
  const { t } = useT();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!pos || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPlace({ left: Math.max(8, Math.min(pos.x - r.width, window.innerWidth - r.width - 8)), top: Math.min(pos.y + 6, window.innerHeight - r.height - 8) });
  }, [pos]);
  useEffect(() => {
    if (!pos) return;
    const close = (e: Event) => {
      if (e instanceof globalThis.MouseEvent && ref.current?.contains(e.target as Node)) return;
      setPos(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPos(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [pos]);

  const cfg = table.config;
  const move = (i: number, d: -1 | 1) => {
    const next = [...cfg];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    table.setConfig(next);
  };

  return (
    <>
      <button
        onClick={(e: MouseEvent) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setPos(pos ? null : { x: r.right, y: r.bottom });
        }}
        className={cn("rounded-lg p-1.5 text-subtle hover:bg-surface hover:text-fg", pos && "bg-surface text-fg")}
        aria-label={t("table.columns")}
        title={t("table.columns")}
      >
        <Columns3 className="size-4" />
      </button>
      {pos &&
        createPortal(
          <div ref={ref} style={place} className="fixed z-[80] w-64 rounded-2xl border border-line bg-surface p-1.5 shadow-float animate-fade-up">
            <div className="px-2.5 pt-1.5 pb-1 text-[11.5px] font-bold tracking-wider text-subtle uppercase">{t("table.columns")}</div>
            {cfg.map((c, i) => {
              const def = table.defs.find((d) => d.id === c.id)!;
              return (
                <div key={c.id} className="group flex items-center gap-1 rounded-xl pr-1 hover:bg-surface-2">
                  <button
                    disabled={def.required}
                    onClick={() => table.setConfig(cfg.map((x) => (x.id === c.id ? { ...x, visible: !x.visible } : x)))}
                    className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left text-[13.5px] font-medium disabled:cursor-default"
                  >
                    <span
                      className={cn(
                        "flex size-4.5 shrink-0 items-center justify-center rounded-md border-2",
                        c.visible ? "border-accent bg-accent text-white" : "border-line-strong",
                        def.required && "opacity-50",
                      )}
                    >
                      {c.visible && <Check className="size-3" strokeWidth={3} />}
                    </span>
                    <span className="truncate">{def.label}</span>
                  </button>
                  <button onClick={() => move(i, -1)} disabled={i === 0} className="rounded-md p-1 text-subtle opacity-0 group-hover:opacity-100 hover:text-fg disabled:opacity-0" aria-label={t("areas.up")}>
                    <ChevronUp className="size-3.5" />
                  </button>
                  <button
                    onClick={() => move(i, 1)}
                    disabled={i === cfg.length - 1}
                    className="rounded-md p-1 text-subtle opacity-0 group-hover:opacity-100 hover:text-fg disabled:opacity-0"
                    aria-label={t("areas.down")}
                  >
                    <ChevronDown className="size-3.5" />
                  </button>
                </div>
              );
            })}
            <div className="mt-1 border-t border-line pt-1">
              <button onClick={() => table.setConfig(null)} className="w-full rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-accent hover:bg-surface-2">
                {t("table.reset")}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * Phone version of the table head: no column picker, just the sort keys as tappable labels.
 * The first option sits on the left (the name column), the rest on the right.
 */
export function MobileSortHead({
  options,
  sort,
}: {
  options: { key: string; label: string }[];
  sort: { key: string; dir: 1 | -1; onSort: (key: string) => void };
}) {
  const [first, ...rest] = options;
  const btn = (o: { key: string; label: string }) => {
    const active = sort.key === o.key;
    return (
      <button
        key={o.key}
        onClick={() => sort.onSort(o.key)}
        aria-pressed={active}
        className={cn(
          "flex h-full items-center gap-1 px-2 text-[12.5px] font-semibold transition",
          active ? "text-accent" : "text-subtle active:text-fg",
        )}
      >
        {o.label}
        {active && (sort.dir === 1 ? <ArrowUp className="size-3.5 shrink-0" /> : <ArrowDown className="size-3.5 shrink-0" />)}
      </button>
    );
  };
  return (
    <div className="flex h-10 items-center justify-between border-b border-line bg-surface-2/60 px-1.5">
      {first && btn(first)}
      <div className="flex h-full items-center">{rest.map(btn)}</div>
    </div>
  );
}
