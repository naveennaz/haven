# Haven — Media Albums

A polished photo & video album browser backed by Cloudflare R2, plus a local admin panel for uploads.

## Stack

- [Vite](https://vite.dev/) + [React](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- Small Express API (`server/`) that talks to R2 with the AWS S3 SDK
- Public gallery reads album/media listings from R2 (no login); admin uploads stay authenticated

## Setup

```bash
npm install
cp .env.example .env
```

Edit `.env` with your R2 keys and admin username/password (see below). Never commit `.env`.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | Recommended | Cloudflare account ID (documentation / convenience) |
| `R2_ACCESS_KEY_ID` | Yes (for uploads / gallery) | R2 API token access key ID |
| `R2_SECRET_ACCESS_KEY` | Yes (for uploads / gallery) | R2 API token secret access key |
| `R2_BUCKET` | Yes | Bucket name (default / example: `haven`) |
| `R2_ENDPOINT` | Yes | S3 API endpoint, e.g. `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `R2_PUBLIC_URL_BASE` | No | Optional public base for object links (`https://…r2.dev` or custom domain). If unset, the API proxies media via `GET /api/media/*` |
| `ADMIN_USERNAME` | Yes | Username for `/admin` login |
| `ADMIN_PASSWORD` | Yes | Password for `/admin` login |
| `PORT` | No | API port (default `8787`; Vite proxies `/api` here in dev) |

Secrets stay on the API server only. The React app never embeds R2 keys or the admin password in builds.

## Object → album convention

Admin uploads use an optional **key prefix / album folder**. The public gallery groups media by that prefix:

| Object key | Album id | Album title |
| --- | --- | --- |
| `albums/japan-2024/tokyo.jpg` | `albums/japan-2024` | Japan 2024 |
| `albums/japan-2024/day2/clip.mp4` | `albums/japan-2024` | Japan 2024 |
| `coastal-light/pier.jpg` | `coastal-light` | Coastal Light |
| `loose-shot.jpg` (no folder) | `_ungrouped` | Ungrouped |

Recommended layout (matches the admin placeholder):

```text
albums/{album-slug}/photo.jpg
albums/{album-slug}/nested/video.mp4
```

- Title is inferred from the last folder segment (`japan-2024` → `Japan 2024`).
- Photo/video counts come from object extensions (images: jpg/png/webp/…, videos: mp4/webm/mov/…).
- Cover defaults to the newest image in the album (by `LastModified`), unless an album thumbnail is set in meta. Video-only albums use a UI placeholder until an image exists.
- Tags / location / long descriptions are empty for now.

### Featured albums, hero image & album thumbnails

The public home page shows **only featured albums** and uses a **selected hero image**. Per-album cover images are optional. Choices are stored in R2 at `.haven/meta.json`:

```json
{
  "heroImageKey": "albums/japan-2024/tokyo.jpg",
  "featuredAlbumIds": ["albums/japan-2024", "Screenshots"],
  "albumThumbnails": {
    "albums/japan-2024": "albums/japan-2024/cover.jpg"
  }
}
```

- `featuredAlbumIds` must match album ids from the convention above (folder prefix without a trailing slash).
- `heroImageKey` is an object key in the bucket (usually an image). The API returns a viewable `heroImageUrl` (public base or `/api/media/…`).
- `albumThumbnails` maps album id → object key. When set, public album cards (and album detail cover) use that image; otherwise the newest image in the folder is used.
- If `featuredAlbumIds` is missing or empty, the home page shows an empty featured state (it does **not** silently list every folder).

**Admin how-to**

1. Open `/admin` and sign in.
2. In **Bucket objects**, open the album folder (e.g. `albums` → `japan-2024`).
3. Click **Feature** on that folder row (or use **Feature …** in the **Public gallery** panel while inside the folder).
4. On any image row (or in the View modal), click **Set as hero** for the landing background, and/or **Set as album thumbnail** for that album’s cover.
5. Refresh `/` — the hero background and album grid use those settings.

Settings are also editable via authenticated `GET` / `PUT /api/meta`.

## Media URLs: public base vs proxy

1. **`R2_PUBLIC_URL_BASE` set** — album JSON uses absolute public URLs (`{base}/{key}`). Enable a public bucket / custom domain in Cloudflare.
2. **Unset (default / reliable)** — album JSON uses `/api/media/{key…}`. The API streams `GetObject` with the correct `Content-Type` and supports HTTP `Range` so video seeking works. R2 credentials never reach the browser.

## Create an R2 API token

1. Open [Cloudflare Dashboard](https://dash.cloudflare.com/) → **R2** → **Manage R2 API Tokens** (or Account API Tokens scoped to R2).
2. Create a token with **Object Read & Write** (or broader) on the `haven` bucket.
3. Copy the **Access Key ID** and **Secret Access Key** into `.env` as `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.
4. Confirm `R2_ENDPOINT` matches the S3 API URL shown for your account.
5. Set `ADMIN_USERNAME` (e.g. `admin`) and a strong `ADMIN_PASSWORD` for the local admin panel. If the password contains `#`, `$`, or spaces, wrap it in **single quotes** in `.env` (e.g. `ADMIN_PASSWORD='p@ss#word$1'`). An unquoted `#` is treated as a comment and silently truncates the value. Restart the API after changing `.env` (`tsx watch` does not reload env on its own).

## Run

One command runs the UI and API together:

```bash
npm run dev
```

- App: [http://localhost:5173](http://localhost:5173)
- Admin: [http://localhost:5173/admin](http://localhost:5173/admin)
- API: [http://localhost:8787](http://localhost:8787) (proxied as `/api` from Vite)

Or run them separately:

```bash
npm run dev:web
npm run dev:api
```

Production build (UI only, for local checks):

```bash
npm run build
npm run preview
```

Keep `npm run start:api` (or `dev:api`) running alongside preview so the gallery and uploads can reach R2.

For a single process that serves the built SPA and the API together (what Docker uses):

```bash
npm run build
NODE_ENV=production npm start
```

Then open [http://localhost:8787](http://localhost:8787) (or whatever `PORT` is).

## Production with Docker

One container runs Express with `NODE_ENV=production`: it serves the Vite `dist` build for `/` and `/admin`, and handles all `/api/*` routes (including the media proxy when `R2_PUBLIC_URL_BASE` is unset).

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and Docker Compose v2
- A filled `.env` (from `.env.example`) with R2 + admin credentials — **never bake secrets into the image**

### Required env vars

Same as local (see table above). Compose injects them with `env_file: .env` and sets `NODE_ENV=production`. Default mapping: **host `8084` → container `8787`**. The built image is tagged **`haven:latest`**; the container is named **`haven`**.

### Build and run

```bash
cp .env.example .env
# edit .env with R2_* and ADMIN_* values

docker compose up --build -d
```

Useful commands:

```bash
docker compose logs -f          # follow logs
docker compose ps               # status / health
curl http://localhost:8084/api/health
docker compose down             # stop
```

Or without Compose:

```bash
docker build -t haven:latest .
docker run --rm -p 8084:8787 --name haven --env-file .env -e NODE_ENV=production haven:latest
```

### URLs after deploy

| URL | Purpose |
| --- | --- |
| `http://localhost:8084/` | Public gallery |
| `http://localhost:8084/admin` | Admin login / uploads |
| `http://localhost:8084/api/health` | Config/health (no secrets) |
| `http://localhost:8084/api/albums` | Public album list |

SPA routes such as `/admin` are served via Express static + `index.html` fallback. API paths always take precedence.

### Media: `R2_PUBLIC_URL_BASE` vs proxy

- **Unset (recommended default)** — browsers load media from `/api/media/...` on the same origin; the container streams from R2 with Range support. Works with private buckets.
- **Set** — album JSON returns absolute public URLs; enable a public bucket / custom domain in Cloudflare. The container does not need to proxy bytes for those objects.

### Healthcheck

The image and Compose file probe `GET /api/health`. A healthy response means the process is up; check the JSON for `r2Configured` / `adminConfigured` if gallery or login fail.

### Notes

- `.env` is listed in `.dockerignore` and must not be copied into the image.
- Changing env vars requires recreating the container (`docker compose up -d --force-recreate`).
- Put a reverse proxy (Caddy/nginx/Traefik) in front for TLS in real production; keep this container as the app origin.

### Deploy from Windows (`deploy.bat`)

`deploy.bat` pushes (optional) to GitHub, then SSHs to the production host, `git pull`s `main` into `/root/haven`, and runs `docker compose up --build -d`. Secrets are never hardcoded in the bat file; the server must already have a `.env`.

Each run writes a timestamped log under `logs\` (e.g. `logs\deploy-20260308-161430.log`) and updates `logs\deploy-latest.log`. Git push, SSH, and remote command stdout/stderr go there — open that file if a deploy fails. The `logs/` folder is gitignored.

```bat
deploy.bat              REM prompts: push current branch to origin?
deploy.bat --push       REM git push, then deploy
deploy.bat --yes        REM deploy without pushing
deploy.bat --upload-env REM also scp local .env (first-time / rare)
```

Edit `SSH_KEY`, `SSH_HOST`, `SSH_USER`, and `REMOTE_DIR` at the top of `deploy.bat` if the server changes.

**One-time server setup**

1. Install Docker Engine + Compose plugin, and `git`.
2. Ensure the SSH key in `deploy.bat` can log in as the deploy user.
3. Create `/root/haven/.env` from `.env.example` (R2 + admin credentials), or run `deploy.bat --upload-env` once.
4. Open host port **8084** (or terminate TLS on a reverse proxy in front of the container).

After deploy: `http://<host>:8084/`, `/admin`, and `/api/health`.

## Upload via admin → see on home

1. Fill `.env` (`ADMIN_USERNAME`, `ADMIN_PASSWORD`, R2 keys). Quote passwords that include `#`/`$`/spaces. Restart `npm run dev` so the API reloads env.
2. Open `/admin` and sign in.
3. Set **key prefix / album folder** to e.g. `albums/japan-2024`.
4. Choose files or a folder, upload, then confirm keys in **Bucket objects**.
5. In Admin, **Feature** the album folder and optionally **Set as hero** on an image.
6. Open the home page (`/`) — `GET /api/albums` lists featured albums only; open one to browse media in the lightbox.
7. Refresh the home page after more uploads or meta changes.

If credentials are missing, admin shows a configure message instead of crashing. `GET /api/health` reports which env vars are still empty (no secrets are returned).

## Public gallery API

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/albums` | None | Featured albums only + `heroImageUrl` / `featuredAlbumIds` from `.haven/meta.json` |
| `GET` | `/api/albums/*id` | None | Album detail + media items (`id` is the prefix, e.g. `albums/japan-2024`) |
| `GET` | `/api/media/*key` | None | Stream object bytes from R2 (used when `R2_PUBLIC_URL_BASE` is empty) |

Admin-only routes remain: `POST /api/login`, `POST /api/logout`, `GET /api/status`, `GET /api/objects`, `GET /api/meta`, `PUT /api/meta`, `PUT /api/upload`.

## Authentication flow (admin only)

1. Browser posts `{ username, password }` to `POST /api/login`.
2. API compares credentials with timing-safe equality against `ADMIN_USERNAME` / `ADMIN_PASSWORD`.
3. On success it returns an opaque **session token** (valid ~24h, held in API memory).
4. The admin UI stores that token in `sessionStorage` and sends `Authorization: Bearer <session>` on later `/api/*` calls (list/upload). The password is not resent.
5. `POST /api/logout` (authenticated) revokes the session; closing the tab clears `sessionStorage`.

Sessions are in-memory only — restarting the API invalidates existing tokens. The public gallery never requires a session.

## Architecture

```
Browser (/)         --GET /api/albums|albums/:id-->  Express API  --ListObjects-->  R2
Browser (media)     --GET /api/media/*  (or public URL)---------->  Express / R2 public host
Browser (/admin)    --POST /api/login --> session --> /api/upload|objects --> R2
```

- `PUT /api/upload?key=…&prefix=…` streams the file body to R2 with the browser `Content-Type`.
- `GET /api/objects?prefix=…` lists objects for the admin table.
- Auth after login: `Authorization: Bearer <session token>` from `POST /api/login`.

## Features

- Featured-only public album grid + selectable hero image (via `.haven/meta.json`)
- Per-album cover thumbnails (`albumThumbnails` in meta; falls back to newest image)
- R2-backed album cover grid with photo/video counts
- Album detail with responsive masonry-style media grid
- Lightbox viewer for images and playable videos (keyboard: ←/→, Esc)
- Search across title, tags, location, and date (when present)
- Tag filter chips (when albums have tags)
- Loading / empty / error states for the public gallery
- Admin R2 uploader (multi-file, folder, progress, listing) + Feature / Set as hero / Set as album thumbnail controls

## Visual direction

Midnight gallery atmosphere — Syne + Figtree typography, teal/gold accents over full-bleed photographic imagery. The admin surface reuses the same palette in a compact upload-focused layout.
