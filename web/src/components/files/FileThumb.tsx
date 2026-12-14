import { useState } from "react";
import {
  Archive,
  File,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  Presentation,
  ScrollText,
  type LucideIcon,
} from "lucide-react";
import { fileKind, previewUrl, type FileKind } from "@/lib/files";
import { cn } from "@/components/ui";

export const kindStyle: Record<FileKind, { icon: LucideIcon; color: string }> = {
  folder: { icon: Folder, color: "#7c6cff" },
  image: { icon: FileImage, color: "#f59e0b" },
  video: { icon: FileVideo, color: "#ef4444" },
  audio: { icon: FileAudio, color: "#ec4899" },
  pdf: { icon: FileText, color: "#e5484d" },
  text: { icon: FileCode2, color: "#64748b" },
  markdown: { icon: ScrollText, color: "#0ea5e9" },
  document: { icon: FileText, color: "#3b82f6" },
  spreadsheet: { icon: FileSpreadsheet, color: "#16a34a" },
  presentation: { icon: Presentation, color: "#f97316" },
  archive: { icon: Archive, color: "#a16207" },
  other: { icon: File, color: "#8a93a6" },
};

interface ThumbSource {
  type: "dir" | "file";
  mime: string;
  name: string;
  fileId: number | null;
  etag: string;
  hasPreview: boolean;
  drive?: string;
  path?: string;
}

/** Small square icon for list rows. */
export function FileIcon({ entry, className }: { entry: ThumbSource; className?: string }) {
  const kind = fileKind(entry);
  const { icon: Icon, color } = kindStyle[kind];
  const [failed, setFailed] = useState(false);
  const src = entry.hasPreview && !failed ? previewUrl(entry, 96) : null;
  if (src) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        className={cn("size-10 shrink-0 rounded-xl object-cover bg-surface-2", className)}
      />
    );
  }
  return (
    <span
      className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-xl", className)}
      style={{ background: `color-mix(in oklab, ${color} 14%, transparent)`, color }}
    >
      <Icon className="size-5" strokeWidth={2} fill={kind === "folder" ? "currentColor" : "none"} fillOpacity={0.2} />
    </span>
  );
}

/** Large card visual for grid views. */
export function FileTile({ entry, className }: { entry: ThumbSource; className?: string }) {
  const kind = fileKind(entry);
  const { icon: Icon, color } = kindStyle[kind];
  const [failed, setFailed] = useState(false);
  const src = entry.hasPreview && !failed ? previewUrl(entry, 384) : null;
  return (
    <div
      className={cn("relative aspect-[4/3] w-full overflow-hidden rounded-2xl", className)}
      style={{ background: src ? "var(--surface-2)" : `linear-gradient(150deg, color-mix(in oklab, ${color} 16%, var(--surface-2)), color-mix(in oklab, ${color} 6%, var(--surface-2)))` }}
    >
      {src ? (
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center" style={{ color }}>
          <Icon className="size-12" strokeWidth={1.6} fill={kind === "folder" ? "currentColor" : "none"} fillOpacity={0.25} />
        </div>
      )}
    </div>
  );
}
