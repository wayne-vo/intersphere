<p align="center">
  <img src="web/public/icons/icon-192.png" width="96" alt="Intersphere logo" />
</p>

<h1 align="center">Intersphere</h1>

<p align="center">
  Your files, documents and photos in one place.<br />
  A self-hosted web app that brings <b>Nextcloud</b> (with <b>Euro-Office</b>), <b>Paperless-ngx</b> and <b>Immich</b> together.
</p>

---

Intersphere is a mobile-first web app (PWA) for people who self-host their digital life. Install it on your iPhone or iPad home screen and get one fast, good-looking app for your cloud files, your scanned paperwork and your photo library, with light and dark mode and a proper tablet and desktop layout.

Intersphere does not store your data. It talks to the services you already run, with each user's own account.

> **Status:** early, but usable: files, office editing, Paperless and Immich are in. See the [roadmap](#roadmap).

<p align="center">
  <img src="docs/today-phone.jpg" width="260" alt="Today on iPhone" />
  &nbsp;
  <img src="docs/today-desktop.jpg" width="520" alt="Today on desktop" />
</p>

| Files | Documents | Photos |
|---|---|---|
| ![Files](docs/files.jpg) | ![Document](docs/document.jpg) | ![Photos](docs/photos.jpg) |

<sub>Screenshots use demo data.</sub>

## Features

- **Today**: quick actions (upload, scan to Paperless, new document), “continue where you left off”, your top-level folders as areas, the Paperless inbox, latest photos and service statistics.
- **Search everything** (⌘K): Nextcloud files, Paperless full text and Immich smart search in one place.
- **Files (Nextcloud)**: gallery and list views, sorting, search, drag & drop and multi-file uploads, new folders, rename, move, copy, favourites, ZIP download, recent, shared and trash, link shares with password, expiry and upload-only folders.
- **Viewer** for photos (swipe), videos, audio, PDFs (pdf.js, works in the iOS home-screen app), text and Markdown.
- **Printing** through the system dialog (AirPrint on iPhone/iPad) for PDFs, images, text and Paperless documents. PDF pages are rendered with pdf.js first, so it also works in the iOS home-screen app.
- **More locations**: connect other servers via SMB/Samba, SFTP (SSH, password or key, host key pinned on first connect), WebDAV and FTP/FTPS. They appear in the sidebar and use the same file manager (browse, upload, download, rename, move, delete, copy to Nextcloud).
- **Finder-like sidebar**: drag folders into the sidebar to pin them, drag shortcuts to reorder, drop files on a pinned folder to move them there. Areas, albums and people can be pinned too.
- **Profile pictures**: upload one or pick it from Immich (photos or people), then crop.
- **Office (Euro-Office / ONLYOFFICE Docs)**: open and edit Word, Excel and PowerPoint files inside Intersphere, create new ones from blank templates. Intersphere acts as the integrator; saves go straight back to Nextcloud.
- **Documents (Paperless-ngx)**: thumbnail grid, full-text search, filters (inbox, tags, correspondent, type), detail view with PDF preview, editable metadata, tags and notes, uploads with processing status, and “send to Paperless” from your files.
- **Photos (Immich)**: month timeline, albums, people, favourites, smart search and a full-screen viewer with EXIF info. Works with Immich 1.x and 2.x.
- **Accounts for your household or team.** The first account becomes the administrator and invites the others.
- **Per-user connections.** Every user signs in to their own Nextcloud (via the official Login Flow, so 2FA works), Paperless-ngx (password or API token) and Immich (password or API key). Credentials are stored encrypted (AES-256-GCM).
- **Admin-configurable services.** Public and optional internal addresses per service (for example `http://192.168.1.20:8000` on your LAN), self-signed certificates and a built-in connection test.
- **Today dashboard** with storage, document and photo statistics.
- **Light, dark and system themes**, plus German and English.
- **Installable PWA** with an iPhone tab bar and an iPad/desktop sidebar.
- **One container**, SQLite inside, no extra database.

## Quick start

```bash
mkdir intersphere && cd intersphere
curl -O https://raw.githubusercontent.com/wayne-vo/intersphere/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/wayne-vo/intersphere/main/.env.example
# set INTERSPHERE_SECRET and PUBLIC_URL in .env
echo "INTERSPHERE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d
```

Put a reverse proxy with HTTPS in front of port `3000` (Nginx Proxy Manager, Caddy, Traefik, …), open your `PUBLIC_URL` and create the first account.

> ⚠️ **Never change `INTERSPHERE_SECRET`** after the first start. It encrypts the stored credentials; with a new secret every user has to reconnect their services.

### Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `INTERSPHERE_SECRET` | yes | At least 32 characters, e.g. `openssl rand -hex 32`. Encrypts stored credentials. |
| `PUBLIC_URL` | recommended | The address users open, e.g. `https://app.example.com`. Enables secure cookies and is needed for office editing. |
| `INTERSPHERE_PORT` | no | Host port in `docker-compose.yml` (default `3000`). |
| `SECURE_COOKIES` | no | Override the cookie `Secure` flag (`true`/`false`). Defaults to `true` when `PUBLIC_URL` uses https. |
| `SESSION_DAYS` | no | Session lifetime (default `30`). |
| `TZ` | no | Time zone. |

Data lives in the `/data` volume (`intersphere.db`). Back it up together with your `.env`.

If you bind-mount a host folder instead of the named volume, give it to UID 1000: `chown -R 1000:1000 ./data`.

## Connecting the services

Sign in as administrator → **Settings → Services**:

| Service | Public address | Notes |
| --- | --- | --- |
| Nextcloud | `https://cloud.example.com` | Users connect via Nextcloud Login Flow v2. An app password named “Intersphere” is created. |
| Paperless-ngx | `https://paperless.example.com` | Users enter their password once (exchanged for an API token) or paste a token. |
| Immich | `https://photos.example.com` | Users enter their password once (Intersphere creates an API key) or paste an API key. |
| Euro-Office | `https://cloud.example.com/eurooffice` | Document Server URL and JWT secret. For Nextcloud AIO: `docker exec --user www-data nextcloud-aio-nextcloud php occ config:app:get eurooffice jwt_secret`. The Document Server must be able to reach Intersphere (`PUBLIC_URL`, or the optional “Intersphere address” setting) to load and save documents. |

The optional **internal address** is what the Intersphere server uses to reach a service, for example when it runs on the same LAN. Browsers always get the public address.

## Development

```bash
npm install
npm run dev -w server   # API on :3000 (uses ./.data)
npm run dev -w web      # Vite on :5173 with /api proxied
```

Stack: Node 24, [Hono](https://hono.dev), `node:sqlite`, React 19, Vite, Tailwind CSS 4, TanStack Query.

## Roadmap

1. ✅ Accounts, admin, service setup, connections, app shell, Docker
2. ✅ Nextcloud files: browse, preview, upload, folders, favourites, sharing, trash
3. ✅ Office: open and edit documents with Euro-Office inside Intersphere
4. ✅ Paperless-ngx: search, tags, correspondents, PDF preview, upload
5. ✅ Immich: timeline, albums, people, smart search
6. ✅ Today page and unified search
7. Next: multi-select, offline app shell, uploading photos to Immich, OIDC sign-in, versioned releases

## License

[AGPL-3.0-or-later](LICENSE). Intersphere is an independent project and is not affiliated with Nextcloud GmbH, Paperless-ngx or Immich.

### Formerly NexDesk

The project was called NexDesk until December 2026. Existing installations keep working without changes:
`NEXDESK_*` variables are still read, an existing `nexdesk.db` keeps being used, sessions stay signed in,
settings stored in the browser are carried over, and every image is also published as `ghcr.io/wayne-vo/nexdesk`.
To switch to the new names at your own pace, change the image to `ghcr.io/wayne-vo/intersphere` and the variables to `INTERSPHERE_*`.
On iPhone/iPad, remove the app from the home screen and add it again to get the new name and icon.

## Two-factor sign-in

Every user can turn on two-factor sign-in (TOTP) under **Settings → Security**. It works with any authenticator app (Vaultwarden/Bitwarden, Apple Passwords, 2FAS, Google Authenticator …). Ten one-time recovery codes are shown once when it is turned on.

- An administrator can reset another user's second factor under **Settings → Users**.
- Locked out yourself? Run inside the container:
  ```sh
  docker exec -it intersphere node server/dist/cli.js reset-2fa <username>
  ```

## Automatic updates (optional)

A systemd timer checks GitHub every minute. When `main` has a new commit and its image is built, it pulls `ghcr.io/wayne-vo/intersphere:sha-<commit>`, restarts the `intersphere` service of your own compose file and waits for the health check. If Intersphere does not become healthy within 4 minutes, it switches back to the previous image and skips that commit. Your compose file and data are never touched.

```sh
curl -fsSL https://raw.githubusercontent.com/wayne-vo/intersphere/main/deploy/auto-update-einrichten.sh | bash -s /root/intersphere
journalctl -u intersphere-update -n 50          # log
systemctl disable --now intersphere-update.timer # turn off
```

