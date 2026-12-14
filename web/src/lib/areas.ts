import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface Area {
  id: string;
  name: string;
  color: string;
  ncPath: string | null;
  paperlessTag: number | null;
  immichAlbum: string | null;
  position: number;
}

export type AreaInput = Pick<Area, "name" | "color" | "ncPath" | "paperlessTag" | "immichAlbum">;

export interface AreaSuggestion {
  name: string;
  color: string;
  ncPath: string | null;
  paperlessTag: number | null;
  documents: number;
  recommended: boolean;
  source: "tag" | "folder";
}

export const areasKey = ["areas"] as const;

export function useAreas() {
  return useQuery({ queryKey: areasKey, queryFn: () => api<Area[]>("/areas"), staleTime: 60_000 });
}

export function useAreaSuggestions(enabled: boolean) {
  return useQuery({
    queryKey: ["areas", "suggestions"],
    queryFn: () => api<{ items: AreaSuggestion[]; errors: Record<string, string> }>("/areas/suggestions"),
    enabled,
    staleTime: 0,
  });
}

export const areaPalette = ["#7c6cff", "#3b82f6", "#0ea5e9", "#14b8a6", "#16a34a", "#f59e0b", "#f97316", "#e5484d", "#ec4899", "#d946ef", "#8b5cf6", "#64748b"];

/** White text on dark colours, dark text on light ones (Paperless tags are often pastel). */
export function isLight(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
}

export function tileStyle(color: string) {
  return {
    background: `radial-gradient(120% 90% at 85% 0%, color-mix(in oklab, ${color} 70%, white) 0%, transparent 55%), linear-gradient(150deg, ${color} 0%, color-mix(in oklab, ${color} 78%, black) 100%)`,
    color: isLight(color) ? "#14121f" : "#ffffff",
  };
}
