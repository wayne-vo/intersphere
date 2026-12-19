import { useMemo, useState } from "react";
import { Link } from "react-router";
import { ChevronRight, Folder, Images } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { thumb, useAlbums, useFolderTree } from "@/lib/photos";

/**
 * Photo search, first part: folders and albums whose name matches the search text. Immich's
 * smart search only finds photos, so names are matched here (folder tree and album list are
 * cached anyway). Every word has to appear in the name; case, accents and extra spaces do not
 * matter. A tap opens the folder or album.
 */

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** 0 = name starts with the text, 1 = a word starts with it, 2 = somewhere inside. */
function score(name: string, words: string[], whole: string) {
  const n = norm(name);
  if (!words.every((w) => n.includes(w))) return -1;
  if (n.startsWith(whole)) return 0;
  if (n.split(/[\s\-_/.,]+/).some((p) => p.startsWith(words[0]))) return 1;
  return 2;
}

function rank<T>(list: T[], name: (x: T) => string, text: string) {
  const whole = norm(text);
  const words = whole.split(" ").filter(Boolean);
  if (!words.length) return [];
  return list
    .map((x) => ({ x, s: score(name(x), words, whole) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => a.s - b.s || name(a.x).localeCompare(name(b.x), "de", { numeric: true, sensitivity: "base" }))
    .map((r) => r.x);
}

const LIMIT = 5;

export function useSearchMatches(text: string) {
  const tree = useFolderTree(!!text);
  const albums = useAlbums(!!text);
  const folders = useMemo(() => {
    const nodes = tree.data ?? [];
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return rank(nodes, (n) => n.name, text).map((n) => {
      // The parent path, so two folders called "2019" can be told apart.
      const trail: string[] = [];
      for (let p = n.parentId ? byId.get(n.parentId) : undefined; p; p = p.parentId ? byId.get(p.parentId) : undefined) trail.unshift(p.name);
      return { ...n, trail };
    });
  }, [tree.data, text]);
  const albumHits = useMemo(() => rank(albums.data ?? [], (a) => a.name, text), [albums.data, text]);
  return { folders, albums: albumHits, any: folders.length + albumHits.length > 0 };
}

export function SearchMatches({ text }: { text: string }) {
  const { t, locale } = useT();
  const { folders, albums } = useSearchMatches(text);
  const [allFolders, setAllFolders] = useState(false);
  const [allAlbums, setAllAlbums] = useState(false);
  if (!folders.length && !albums.length) return null;
  return (
    <div className="space-y-5 pb-5">
      {folders.length > 0 && (
        <Group title={t("photos.folders")} count={folders.length} more={!allFolders && folders.length > LIMIT} onMore={() => setAllFolders(true)}>
          {(allFolders ? folders : folders.slice(0, LIMIT)).map((f) => (
            <Row
              key={f.id}
              to={`/photos/folders/${f.id}`}
              icon={
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[color-mix(in_oklab,var(--svc-immich)_14%,transparent)] text-[var(--svc-immich)]">
                  <Folder className="size-5" />
                </span>
              }
              name={f.name}
              detail={f.trail.length ? f.trail.join(" › ") : t("photos.folders")}
            />
          ))}
        </Group>
      )}
      {albums.length > 0 && (
        <Group title={t("photos.albums")} count={albums.length} more={!allAlbums && albums.length > LIMIT} onMore={() => setAllAlbums(true)}>
          {(allAlbums ? albums : albums.slice(0, LIMIT)).map((a) => (
            <Row
              key={a.id}
              to={`/photos/albums/${a.id}`}
              icon={
                <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-2 text-subtle">
                  {a.cover ? <img src={thumb(a.cover)} alt="" loading="lazy" className="size-full object-cover" /> : <Images className="size-5" />}
                </span>
              }
              name={a.name}
              detail={t("photos.items", { n: formatNumber(a.count, locale) })}
            />
          ))}
        </Group>
      )}
    </div>
  );
}

function Group({ title, count, more, onMore, children }: { title: string; count: number; more: boolean; onMore: () => void; children: React.ReactNode }) {
  const { t, locale } = useT();
  return (
    <section className="px-4 sm:px-0">
      <h2 className="mb-2 font-display text-[18px] font-extrabold tracking-tight">
        {title}
        <span className="ml-2 text-[13px] font-semibold text-subtle">{formatNumber(count, locale)}</span>
      </h2>
      <div className="overflow-hidden rounded-2xl border border-line bg-surface">
        {children}
        {more && (
          <button onClick={onMore} className="flex h-11 w-full items-center justify-center border-t border-line text-[14px] font-semibold text-accent hover:bg-surface-2">
            {t("photos.searchShowAll", { n: formatNumber(count, locale) })}
          </button>
        )}
      </div>
    </section>
  );
}

function Row({ to, icon, name, detail }: { to: string; icon: React.ReactNode; name: string; detail: string }) {
  return (
    <Link to={to} className="flex min-w-0 items-center gap-3 border-line px-3 py-2 transition not-first:border-t hover:bg-surface-2">
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{name}</span>
        <span className="block truncate text-[12.5px] text-subtle">{detail}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-subtle" />
    </Link>
  );
}
