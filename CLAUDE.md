# NexDesk – notes for contributors and coding agents

Self-hosted PWA that combines Nextcloud (+ Euro-Office), Paperless-ngx and Immich. One container: Hono API + static React app, SQLite in `/data`.

## Layout
- `server/` – Node 24 / TypeScript / Hono. Entry `src/index.ts`.
  - `db.ts` – `node:sqlite`, append-only migrations (never edit an existing one, add a new entry).
  - `auth.ts` – cookie sessions (hashed tokens), `requireUser` / `requireAdmin`, CSRF via mandatory `x-nexdesk: 1` header on non-GET requests.
  - `settings.ts` – admin service config (encrypted in `settings`), zod schema.
  - `services/` – one module per upstream service. All upstream calls go through `services/http.ts` (`call`/`callJson`), which maps failures to `ServiceError` codes. Never call upstream services from the browser.
  - `routes/` – `auth`, `me`, `admin`, `connections`, `dashboard`, `files` (Nextcloud WebDAV/OCS), `office` (Euro-Office integrator: signed file links + save callback, exempt from CSRF), `paperless`, `photos` (Immich).
  - `templates/` – blank docx/xlsx/pptx for “new document”.
- `web/` – React 19 + Vite + Tailwind 4 + TanStack Query + react-router 7.
  - Design tokens are CSS variables in `src/index.css` (light default, `.dark` override). Use `bg-surface`, `text-muted`, `border-line`, `text-accent` etc. – no hard-coded colours outside the service palette.
  - All UI strings go through `useT()` (`src/lib/i18n.ts`); add keys to both `de` and `en` (typecheck enforces this).
  - Mobile: floating tab bar. `md+`: sidebar (icon-only until `lg`).
  - Pages are lazy-loaded in `App.tsx`. Files logic lives in `components/files/useFileController.tsx` (open/viewer/menu/dialogs), shared by Files, Today and Search.
  - `PdfView` (pdf.js) is used for Nextcloud PDFs and Paperless previews.

## Testing without real services
- There is no Nextcloud/Paperless/Immich in CI. For local UI work, small stand-ins that speak the same APIs were used (WebDAV + SEARCH + OCS shares, Paperless REST, Immich timeline/albums/people). Build them ad hoc if needed; do not commit them.

## Conventions
- Upstream credentials are per user, encrypted with `NEXDESK_SECRET` (`crypto.ts`). Never return them to the client.
- Service errors are returned as HTTP 502 `{ error: code, service }` so the client never mistakes them for its own 401.
- No trademarked logos of the integrated services; use `ServiceIcon`.
- Check: `npm run typecheck && npm run build`.

## Workflow
- Work on a branch, open a PR, and merge it directly (squash) – the owner wants PRs merged without asking.
- Pushing to `main` publishes `ghcr.io/wayne-vo/nexdesk:latest` via GitHub Actions.
