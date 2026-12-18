# Intersphere – notes for contributors and coding agents

Self-hosted PWA that combines Nextcloud (+ Euro-Office), Paperless-ngx and Immich. One container: Hono API + static React app, SQLite in `/data`.

## Layout
- `server/` – Node 24 / TypeScript / Hono. Entry `src/index.ts`.
  - `db.ts` – `node:sqlite`, append-only migrations (never edit an existing one, add a new entry).
  - `totp.ts` / `twofactor.ts` – TOTP 2FA, recovery codes, login challenges; `cli.ts reset-2fa <user>` for lockouts.
  - `auth.ts` – cookie sessions (hashed tokens), `requireUser` / `requireAdmin`, CSRF via mandatory `x-intersphere: 1` header on non-GET requests.
  - `settings.ts` – admin service config (encrypted in `settings`), zod schema.
  - `services/` – one module per upstream service. All upstream calls go through `services/http.ts` (`call`/`callJson`), which maps failures to `ServiceError` codes. Never call upstream services from the browser.
  - `routes/` – `auth`, `me`, `admin`, `connections`, `dashboard`, `files` (Nextcloud WebDAV/OCS), `office` (Euro-Office integrator: signed file links + save callback, exempt from CSRF), `paperless`, `photos` (Immich), `areas` (per-user “Bereiche”: NC folder + Paperless tag + Immich album, suggestions from tags, filing inbox documents).
  - `services/drives/` – external drives (`sftp` via ssh2-sftp-client with TOFU host key, `ftp` via basic-ftp, `webdav` via `http.ts`, `smb` via the `smbclient` CLI from `samba-client` – password only in the `PASSWD` env, names with `"`/`;` rejected). `DriveSession` maps paths below the drive's root and returns the same `FileEntry` shape as Nextcloud (plus `drive`). Routes in `routes/drives.ts` (`/api/drives`, `/api/drives/:id/fs/*`, `to-nextcloud`).
  - Avatars live in their own table (`avatars`), `users.avatar_version` busts caches; `/api/avatars/:id?v=`.
  - `templates/` – blank docx/xlsx/pptx for “new document”.
- `web/` – React 19 + Vite + Tailwind 4 + TanStack Query + react-router 7.
  - Design tokens are CSS variables in `src/index.css` (light default, `.dark` override). Use `bg-surface`, `text-muted`, `border-line`, `text-accent` etc. – no hard-coded colours outside the service palette.
  - All UI strings go through `useT()` (`src/lib/i18n.ts`); add keys to both `de` and `en` (typecheck enforces this).
  - Mobile: floating tab bar. `md+`: sidebar (icon-only until `lg`).
  - Pages are lazy-loaded in `App.tsx`. Files logic lives in `components/files/useFileController.tsx` (open/viewer/menu/dialogs), shared by Files, Today and Search.
  - Photo timeline views "Tage"/"Alle" use `components/photos/Timeline.tsx` (virtual): month heights from bucket counts (days estimated until loaded, scroll position kept when heights change), only rows near the screen are rendered, month lists and thumbnails are held back while flinging (`lib/scrollSpeed.ts`, `Tile defer`), scrubber on the right. Do not go back to rendering whole months. Option "newest at the bottom" (`prefs["photos.newestLast"]`, per user): the timeline is listed oldest first inside `components/photos/PhotoFrame` – its own scroll area (page itself does not scroll, header stays) that starts and stays at the end; code that scrolls must go through `useScrollArea()` (window or frame), not `window` directly. Every screen size uses one photo layout in every view (timeline, albums, folders, people, favourites, album/folder/person pages): `components/photos/PhoneChrome.tsx` – top bar (`PhotoTopBar`; from `md` large title with the service stripe, search field, upload, pin, info panel via `WithPhotoPanel` around the frame, drag & drop), slim on phones (live month title via `setLiveMonth`, icon actions, "…" sheet `PhotoOptionsSheet` for order/tile size/upload), content always in a `PhotoFrame`, section dock (`PhotoDock`) floating at the bottom of the frame (labels from `md`). Nothing in it paints its own page background, so the app's glow stays visible. With newest at the bottom, albums, album/folder photos, favourites and person photos are reversed too and open at the end (`PagedGrid reversed` loads older pages upwards and keeps the distance to the end). No translucent gradients or blur over photos.
  - "Open with" (`openWithOptions` in `components/files/Viewer.tsx`, item menu + viewer button): viewer, code editor (any non-media file, `canOpenAsCode`), web page preview (HTML, `isHtml`), Euro-Office, Nextcloud, download. The choice holds for that one file in the viewer (`OpenAs`). HTML in the code editor has Code / Preview / Both; the preview is a `srcdoc` iframe with an empty `sandbox` (no scripts, opaque origin) – keep it that way.
  - `PdfView` (pdf.js) is used for Nextcloud PDFs and Paperless previews. `lib/print.ts` renders pages to images and prints from the page (iframes are unreliable on iOS).
  - Image editor (`components/editor/ImageEditor.tsx`, lazy via `components/editor/index.tsx`; engine in `lib/imageEdit.ts`, saving in `lib/editSave.ts`): non-destructive `EditState` (geometry, look, mark-up) rendered from a working copy (`pixelBudget()`: iOS ≤ 16 MP, phones 24 MP, computers 50 MP); adjustments/filters run in a WebGL shader in linear light (exposure/white balance) with a hue-preserving tone curve on perceptual lightness, soft roll-off into white and gamut mapping instead of per-channel clipping – do not go back to gamma-space maths with hard `clamp`. Pictures larger than one tile (4096 px) are rendered in tiles with a margin for the detail filters; pass `{ scale }` to `Adjuster.render` so sharpness/definition radii match the full-size result; mark-up is stored in source pixels and mapped through the geometry. JPEG→JPEG keeps the original EXIF (orientation reset, size updated). Nextcloud/drives: overwrite (same format) or copy; Immich: new asset with the original's date/albums/favourite, "replace" trashes the original (Immich cannot swap an asset's file). Viewers check `isEditorOpen()` before handling keys.
  - File entries with `drive` set belong to an external drive: use `fsBase(drive)`, `downloadUrl(path, inline, drive)`, `folderRoute(path, drive)`, `useFolder(path, enabled, drive)`. Cross-place moves are not supported (only “copy to Nextcloud”).
  - Photo folders (`pages/photos/Folders.tsx`, server `routes/photoFolders.ts`): Immich has no folders, so the user's Immich tags are the folder tree (`value` = path "A/B/C") and new folders are created as tags. Immich's tag search includes sub-tags, so "photos directly in a folder" = own minus children. Immich cannot rename or move a tag: PATCH rebuilds the subtree under the new name/parent, re-tags the photos and deletes the old tag only at the end. Names must not contain `/`. Putting photos into a folder is a move (`moveAssets`): they lose every other tag, so a photo lies in exactly one folder – the same rule Immerse uses when it files an album (Immerse places albums by the tags of their photos). A folder reads like a directory: sub-folders, then the albums lying in it, then its "photos without an album" (own photos minus those of its albums; `?all=1` = every photo incl. sub-folders). Which folder an album lies in comes from its photos' tags (`services/photoPlacement.ts`, `placeAlbum`: the own/deepest tag at least half of its photos carry; ties → more words shared with the album name, then shallower, then path) – keep it identical to Immerse's `placeAlbum`. Computing needs one search per tag and album (~30 s for 100 + 70), so it is cached per user for 5 min and pages never wait for it: `peekPlacement` returns null at first, responses say `pending` and the client polls. Moving an album (`PUT /photos/folders/albums`, album menu "In Ordner verschieben") tags all its photos and takes every other tag off (except where another album in that folder holds them).
  - Sidebar shortcuts are `prefs.sidebar` (`lib/sidebar.ts`); drag payload `DRAG_ENTRIES` carries path/name/type/drive. `components/SidebarPlaces.tsx` handles pin, reorder, move-onto-shortcut.

## Testing without real services
- There is no Nextcloud/Paperless/Immich in CI. For local UI work, small stand-ins that speak the same APIs were used (WebDAV + SEARCH + OCS shares, Paperless REST, Immich timeline/albums/people). Build them ad hoc if needed; do not commit them.

## Upstream versions to keep working
- Immich 1.x–3.x: timeline buckets may be objects (old) or column arrays (≥ 1.134); `duration` is "H:MM:SS" (< 3) or milliseconds/null (3.x) – always normalise via `toSeconds`; albums no longer embed `assets` in 3.x (use `search/metadata` with `albumIds`); `shared` → `isShared`; pass `visibility: "timeline"` to searches.
- Paperless-ngx: do not pin an API version in `Accept` (new releases reject old ones with 406).
- Errors inside a page must never blank the whole app: pages render inside `ErrorBoundary` (Shell). Stale lazy chunks after an update trigger one automatic reload.

## Fixed keys
- The encryption salts in `crypto.ts` (`nexdesk:enc:`) and `routes/office.ts` (`nexdesk:office:`) come from the project's former name and must never change: stored credentials and Euro-Office links depend on them.

## App icon
- Icon "Facetten" (six-facet sphere, teal on #0B3238). Sources: `web/public/icons/favicon.svg` (rounded, also the in-app logo) and `maskable.svg` (full bleed, facets inside the 80 % safe zone). PNGs: `rsvg-convert -w 512 favicon.svg -o icon-512.png`, `-w 192 … icon-192.png`, `-w 512 maskable.svg -o icon-maskable-512.png`, `-w 180 maskable.svg -o apple-touch-icon.png`. No SVG masks (Safari renders them blurry). When the icon changes, rename the `ASSETS` cache in `sw.js` so installed apps drop the old one.

## Conventions
- Upstream credentials are per user, encrypted with `INTERSPHERE_SECRET` (`crypto.ts`). Never return them to the client.
- Service errors are returned as HTTP 502 `{ error: code, service }` so the client never mistakes them for its own 401.
- No trademarked logos of the integrated services; use `ServiceIcon`.
- Check: `npm run typecheck && npm run build`.

## Workflow
- Work on a branch, open a PR, and merge it directly (squash) – the owner wants PRs merged without asking.
- Pushing to `main` publishes `ghcr.io/wayne-vo/intersphere:latest` via GitHub Actions.
