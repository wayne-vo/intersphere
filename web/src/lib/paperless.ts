import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface PDoc {
  id: number;
  title: string;
  tags: number[];
  correspondent: number | null;
  documentType: number | null;
  created: string;
  added: string;
  modified: string;
  asn: number | null;
  originalName: string | null;
  pageCount: number | null;
  mime: string | null;
  highlight: string | null;
}

export interface PDocDetail extends PDoc {
  content: string;
  notes: { id: number; note: string; created: string; user: string | null }[];
}

export interface PTag {
  id: number;
  name: string;
  color: string;
  textColor: string;
  isInbox: boolean;
  count: number;
}

export interface PNamed {
  id: number;
  name: string;
  count: number;
}

export interface PMeta {
  tags: PTag[];
  correspondents: PNamed[];
  documentTypes: PNamed[];
}

export interface DocFilter {
  query: string;
  tags: number[];
  correspondent: number | null;
  documentType: number | null;
  inbox: boolean;
  ordering: "-created" | "created" | "-added" | "added" | "title" | "-title";
  /** Virtual folders: created in this year. correspondent/documentType 0 = none set. */
  year?: number | null;
  /** Hidden: documents with any of these tags / correspondents / types are left out. */
  excludeTags?: number[];
  excludeCorrespondents?: number[];
  excludeTypes?: number[];
}

/** Saved default for what the Documents page hides (prefs key `documents.hidden`). */
export interface HiddenDefaults {
  tags: number[];
  correspondents: number[];
  types: number[];
}

export const emptyFilter: DocFilter = { query: "", tags: [], correspondent: null, documentType: null, inbox: false, ordering: "-created" };

export function usePaperlessMeta(enabled = true) {
  return useQuery({ enabled, queryKey: ["paperless", "meta"], queryFn: () => api<PMeta>("/paperless/meta"), staleTime: 5 * 60_000 });
}

export function useDocuments(f: DocFilter, enabled = true, pageSize = 30) {
  return useInfiniteQuery({
    enabled,
    queryKey: ["paperless", "documents", f, pageSize],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ page: String(pageParam), pageSize: String(pageSize) });
      if (f.query.trim()) p.set("query", f.query.trim());
      else p.set("ordering", f.ordering);
      if (f.tags.length) p.set("tags", f.tags.join(","));
      if (f.correspondent != null) p.set("correspondent", String(f.correspondent));
      if (f.documentType != null) p.set("documentType", String(f.documentType));
      if (f.year) p.set("year", String(f.year));
      if (f.excludeTags?.length) p.set("excludeTags", f.excludeTags.join(","));
      if (f.excludeCorrespondents?.length) p.set("excludeCorrespondents", f.excludeCorrespondents.join(","));
      if (f.excludeTypes?.length) p.set("excludeTypes", f.excludeTypes.join(","));
      if (f.inbox) p.set("inbox", "1");
      return api<{ count: number; hasMore: boolean; results: PDoc[] }>(`/paperless/documents?${p}`);
    },
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length + 1 : undefined),
    staleTime: 30_000,
  });
}

export interface IndexEntry {
  id: number;
  y: number;
  c: number | null;
  t: number | null;
  g: number[];
}

/** All documents in short form, for the virtual folders. */
export function useDocumentIndex() {
  return useQuery({ queryKey: ["paperless", "index"], queryFn: () => api<IndexEntry[]>("/paperless/index"), staleTime: 60_000 });
}

export function useDocument(id: number) {
  return useQuery({ queryKey: ["paperless", "document", id], queryFn: () => api<PDocDetail>(`/paperless/documents/${id}`) });
}

export const thumbUrl = (id: number) => `/api/paperless/documents/${id}/thumb`;
export const previewDocUrl = (id: number) => `/api/paperless/documents/${id}/preview`;
export const downloadDocUrl = (id: number, original = false) => `/api/paperless/documents/${id}/download${original ? "?original=1" : ""}`;
