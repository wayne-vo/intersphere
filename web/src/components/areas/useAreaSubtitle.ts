import { useCallback } from "react";
import { useConnections } from "@/lib/api";
import type { Area } from "@/lib/areas";
import { useFolder } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { usePaperlessMeta } from "@/lib/paperless";

/** "12 Dokumente · 1,8 MB" – from data the app already caches (tag counts, root folder sizes). */
export function useAreaSubtitle() {
  const { t, locale } = useT();
  const connections = useConnections();
  const connected = (s: string) => !!connections.data?.find((c) => c.service === s && c.connected);
  const meta = usePaperlessMeta(connected("paperless"));
  const root = useFolder("/", connected("nextcloud"));
  return useCallback(
    (a: Area) => {
      const parts: string[] = [];
      const tag = a.paperlessTag ? meta.data?.tags.find((x) => x.id === a.paperlessTag) : undefined;
      if (tag) parts.push(t(tag.count === 1 ? "areas.docOne" : "areas.docMany", { n: tag.count }));
      const dir = a.ncPath ? root.data?.items.find((i) => i.path === a.ncPath) : undefined;
      if (dir) parts.push(formatBytes(dir.size, locale));
      // Keep "11,4 MB" together when the tile wraps the line.
      return parts.map((x) => x.replace(/ /g, "\u00a0")).join(" · ");
    },
    [meta.data, root.data, t, locale],
  );
}
