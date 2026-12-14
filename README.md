<p align="center">
  <img src="web/public/icons/icon-192.png" width="96" alt="NexDesk logo" />
</p>

<h1 align="center">NexDesk</h1>

<p align="center">
  Your files, documents and photos in one place.<br />
  A self-hosted web app that brings <b>Nextcloud</b> (with <b>Euro-Office</b>), <b>Paperless-ngx</b> and <b>Immich</b> together.
</p>

---

NexDesk is a mobile-first web app (PWA) for people who self-host their digital life. Install it on your iPhone or iPad home screen and get one fast, good-looking app for your cloud files, your scanned paperwork and your photo library, with light and dark mode and a proper tablet and desktop layout.

NexDesk does not store your data. It talks to the services you already run, with each user's own account.

> **Status:** early development. Stage 1 (accounts, service setup, connections, app shell) is done. File browsing, office editing, Paperless and Immich views follow stage by stage. See the [roadmap](#roadmap).

## Features

- **Accounts for your household or team.** The first account becomes the administrator and invites the others.
- **Per-user connections.** Every user signs in to their own Nextcloud (via the official Login Flow, so 2FA works), Paperless-ngx (password or API token) and Immich (password or API key). Credentials are stored encrypted (AES-256-GCM).
- **Admin-configurable services.** Public and optional internal addresses per service (for example `http://192.168.1.20:8000` on your LAN), self-signed certificates and a built-in connection test.
- **Today dashboard** with storage, document and photo statistics.
- **Light, dark and system themes**, plus German and English.
- **Installable PWA** with an iPhone tab bar and an iPad/desktop sidebar.
- **One container**, SQLite inside, no extra database.

## Quick start

```bash
mkdir nexdesk && cd nexdesk
curl -O https://raw.githubusercontent.com/wayne-vo/nexdesk/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/wayne-vo/nexdesk/main/.env.example
# set NEXDESK_SECRET and PUBLIC_URL in .env
echo "NEXDESK_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d
```

Put a reverse proxy with HTTPS in front of port `3000` (Nginx Proxy Manager, Caddy, Traefik, …), open your `PUBLIC_URL` and create the first account.

> ⚠️ **Never change `NEXDESK_SECRET`** after the first start. It encrypts the stored credentials; with a new secret every user has to reconnect their services.

### Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `NEXDESK_SECRET` | yes | At least 32 characters, e.g. `openssl rand -hex 32`. Encrypts stored credentials. |
| `PUBLIC_URL` | recommended | The address users open, e.g. `https://app.example.com`. Enables secure cookies and is needed for office editing. |
| `NEXDESK_PORT` | no | Host port in `docker-compose.yml` (default `3000`). |
| `SECURE_COOKIES` | no | Override the cookie `Secure` flag (`true`/`false`). Defaults to `true` when `PUBLIC_URL` uses https. |
| `SESSION_DAYS` | no | Session lifetime (default `30`). |
| `TZ` | no | Time zone. |

Data lives in the `/data` volume (`nexdesk.db`). Back it up together with your `.env`.

If you bind-mount a host folder instead of the named volume, give it to UID 1000: `chown -R 1000:1000 ./data`.

## Connecting the services

Sign in as administrator → **Settings → Services**:

| Service | Public address | Notes |
| --- | --- | --- |
| Nextcloud | `https://cloud.example.com` | Users connect via Nextcloud Login Flow v2. An app password named “NexDesk” is created. |
| Paperless-ngx | `https://paperless.example.com` | Users enter their password once (exchanged for an API token) or paste a token. |
| Immich | `https://photos.example.com` | Users enter their password once (NexDesk creates an API key) or paste an API key. |
| Euro-Office | `https://cloud.example.com/eurooffice` | Document Server URL and JWT secret. For Nextcloud AIO: `docker exec --user www-data nextcloud-aio-nextcloud php occ config:app:get eurooffice jwt_secret` |

The optional **internal address** is what the NexDesk server uses to reach a service, for example when it runs on the same LAN. Browsers always get the public address.

## Development

```bash
npm install
npm run dev -w server   # API on :3000 (uses ./.data)
npm run dev -w web      # Vite on :5173 with /api proxied
```

Stack: Node 24, [Hono](https://hono.dev), `node:sqlite`, React 19, Vite, Tailwind CSS 4, TanStack Query.

## Roadmap

1. ✅ Accounts, admin, service setup, connections, app shell, Docker
2. Nextcloud files: browse, preview, upload, folders, favourites, sharing, trash
3. Office: open and edit documents with Euro-Office inside NexDesk
4. Paperless-ngx: search, tags, correspondents, PDF preview, upload
5. Immich: timeline, albums, people
6. Unified search, “continue where you left off”, iPad polish
7. Release: docs, screenshots, versioned images

## License

[AGPL-3.0-or-later](LICENSE). NexDesk is an independent project and is not affiliated with Nextcloud GmbH, Paperless-ngx or Immich.
