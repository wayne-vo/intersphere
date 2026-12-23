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

> **Status:** in daily use. Files, office editing, Paperless and Immich are in; see the [changelog](#whats-new-in-020).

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

### Today and search
- **Today**: customisable sections (quick actions, “continue where you left off”, favourites, areas, the Paperless inbox, new documents, recap films, latest photos, services); hide folders from “continue where you left off”.
- **Search everything** (⌘K): Nextcloud files, Paperless full text and Immich smart search in one place.
- **Areas** (“Bereiche”): one place per topic that combines a Nextcloud folder, a Paperless tag and an Immich album. “File into” sends a file to Paperless with the area’s tag; the Paperless inbox shows what still needs a look.
- **Upload anywhere**: the + button asks where things should go – files, documents (optionally with an area) or photos (optionally into an album).

### Files (Nextcloud and more)
- Gallery and list views, configurable and sortable columns, search, multi-select with bulk actions, context menu, drag & drop (also with a finger on the iPad), info panel with preview and details on large screens.
- New folders, rename, move, copy, favourites, ZIP download, recent, shared and trash, link shares with password, expiry and upload-only folders, “To photos” (moves pictures into Immich).
- **Open with**: viewer for photos, videos, audio, PDFs, text and Markdown; a **code editor** (CodeMirror: syntax highlighting, search & replace) for any text file; a safe **web page preview** for HTML; Euro-Office; Nextcloud.
- **Office (Euro-Office / ONLYOFFICE Docs)**: edit Word, Excel and PowerPoint files inside Intersphere and create new ones; saves go straight back to Nextcloud.
- **More locations**: SMB/Samba, SFTP (password or key, host key pinned on first connect), WebDAV and FTP/FTPS in the same file manager.
- **Finder-like sidebar**: pin folders, areas, albums, photo folders and people by dragging them in; reorder; drop files on a pinned folder to move them.
- **Printing** through the system dialog (AirPrint on iPhone/iPad) for PDFs, images, text and Paperless documents.

### Documents (Paperless-ngx)
- Thumbnail grid, full-text search, filters (inbox, tags, correspondent, type) – hide tags, correspondents or types you never want to see and save that as your default.
- **Virtual folders**: year → correspondent, correspondent → year, type → year, tag → year.
- Detail view with PDF preview, editable metadata, tags and notes, share links, uploads with processing status, “send to Paperless” from your files.

### Photos (Immich)
- **Timeline** in years, months, days or all photos, smooth even with tens of thousands of photos; tile size and aspect ratio; optionally **newest at the bottom** like on a phone.
- **Folders** from Immich tags (“Holidays/Sölden”), shown like a directory: sub-folders, then the **albums** that lie in it, then the photos without an album. An album lies in the folder whose tag its photos carry, so every app on the same Immich sees the same structure. Create albums right inside a folder, move albums and photos between folders (a photo lies in one folder).
- Albums, people, favourites, smart search, multi-select (add to album, move to folder, share link, download, favourite, delete), uploads from the iPhone/iPad photo library or by drag & drop, an info panel with EXIF and map.
- “On this day” above the timeline: one card per year.
- Recaps of trips and people as a section of their own, also as a film with music: cuts on the beat, slow camera moves, three moods, your own songs from Nextcloud, and saved as an MP4 right on your device.
- **Image editor** for photos and pictures in your files: adjust, filters, crop/straighten, mark-up; saves as a new photo or replaces the original.
- **Text in photos**: select and copy it, tap phone numbers, addresses and dates, and **translate** it from 22 languages into German or English on your own server (text recognition by Immich 2.2 or newer).
- **QR codes and barcodes**: open the link, join the Wi-Fi or save the contact straight from the photo.
- **Cut out** people, animals and things without their background, then copy or save them.
- **Sort out**: swipe through a pile of photos (month, random, on this day, screenshots, blurry photos, album or folder) – left for the Immich trash, right to keep, with undo and progress per month.
- **Tidy up**: Immich's trash, archive, duplicates side by side, and the **locked folder** behind your Immich PIN.
- **Document photos**: finds photos of receipts and letters in Immich and sends them to Paperless.

### Accounts and app
- **Accounts for your household or team.** The first account becomes the administrator and invites the others.
- **Per-user connections.** Every user signs in to their own Nextcloud (Login Flow, so 2FA works), Paperless-ngx and Immich. Credentials are stored encrypted (AES-256-GCM).
- **Two-factor sign-in** (TOTP with recovery codes) and **passkeys** (Face ID, Touch ID, Windows Hello, security keys).
- **Profile pictures**: upload one or pick it from Immich, then crop.
- **Admin-configurable services** with public and optional internal addresses, self-signed certificates and a connection test.
- **Light, dark and system themes**, German and English.
- **Installable PWA** with an iPhone tab bar and an iPad/desktop sidebar; opens offline with the last loaded state.
- **One container**, SQLite inside, no extra database. Images on `ghcr.io/wayne-vo/intersphere`, optional automatic updates.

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

AI features never send pictures or text to a foreign service. Their models are downloaded once, on first use, into `/data/models` (you can leave that folder out of backups). Pictures are worked on in the browser; translation runs on the server, needs about 500 MB of memory while in use and gives it back after a minute.

If you bind-mount a host folder instead of the named volume, give it to UID 1000: `chown -R 1000:1000 ./data`.

## Connecting the services

Sign in as administrator → **Settings → Services**:

| Service | Public address | Notes |
| --- | --- | --- |
| Nextcloud | `https://cloud.example.com` | Users connect via Nextcloud Login Flow v2. An app password named “Intersphere” is created. |
| Paperless-ngx | `https://paperless.example.com` | Users enter their password once (exchanged for an API token) or paste a token. |
| Immich | `https://photos.example.com` | Users enter their password once (Intersphere creates an API key) or paste an API key. Works with Immich 1.x to 3.x. |
| Euro-Office | `https://cloud.example.com/eurooffice` | Document Server URL and JWT secret. For Nextcloud AIO: `docker exec --user www-data nextcloud-aio-nextcloud php occ config:app:get eurooffice jwt_secret`. The Document Server must be able to reach Intersphere (`PUBLIC_URL`, or the optional “Intersphere address” setting) to load and save documents. |

The optional **internal address** is what the Intersphere server uses to reach a service, for example when it runs on the same LAN. Browsers always get the public address.

## Development

```bash
npm install
npm run dev -w server   # API on :3000 (uses ./.data)
npm run dev -w web      # Vite on :5173 with /api proxied
```

Stack: Node 24, [Hono](https://hono.dev), `node:sqlite`, React 19, Vite, Tailwind CSS 4, TanStack Query.

## What’s new in 0.3.0

Sort out photos by swiping, photo search that finds folders and albums, context menu actions for whole selections, search in hidden documents, a dark sidebar, long downloads that no longer break off, compressed delivery and tighter security. Full notes: [`docs/releases/v0.3.0.md`](docs/releases/v0.3.0.md), earlier: [0.2.0](docs/releases/v0.2.0.md).

## Ideas

- Sign-in with an identity provider (OIDC)

## License

[MIT](LICENSE). Intersphere is an independent project and is not affiliated with Nextcloud GmbH, Paperless-ngx or Immich.

Models and engines keep their own licences: cut-outs use IS-Net (MIT), translation uses [Bergamot](https://browser.mt) and Mozilla's translation models (MPL-2.0), codes are read by ZXing-C++ (Apache-2.0), films are saved with [Mediabunny](https://mediabunny.dev) (MPL-2.0; its AAC encoder contains FFmpeg code, LGPL-2.1). Addresses and licences of the models are listed in `server/src/services/models.ts` and `translationModels.ts`.

The music for films is by Kevin MacLeod ([incompetech.com](https://incompetech.com)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); titles and changes are listed in [`web/src/assets/music`](web/src/assets/music/README.md).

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

