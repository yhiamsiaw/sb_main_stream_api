# EmbedHD Stream API

A lightweight **HLS link scraper** for live sports streams from [embedhd.org](https://embedhd.org). The API scrapes the schedule, resolves the real `.m3u8` URLs, verifies they respond, and returns them as JSON.

> **Low-bandwidth by design.** The server only proxies the small `.m3u8` playlist text (a few KB per request) so the required `Referer` header can be attached. Video segments (`.ts`) are rewritten to point **directly at the origin CDN**, so they stream straight to the player and never touch your server. Safe to host on Render / Railway / Fly free tiers.

---

## Contents
- [Endpoints](#endpoints)
- [Local development](#local-development)
- [Deploy to Render](#deploy-to-render)
- [Deploy to Railway](#deploy-to-railway)
- [Deploy to Fly.io](#deploy-to-flyio)
- [Deploy to a VPS (Docker)](#deploy-to-a-vps-docker)
- [Environment variables](#environment-variables)
- [Playing the stream from a frontend](#playing-the-stream-from-a-frontend)

---

## Endpoints

All endpoints are JSON (except the M3U playlist). CORS is enabled for `*` by default.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/healthz` | Health check — returns `{"status":"ok"}` |
| `GET` | `/api/streams` | All scraped streams with both direct `hlsUrl` and low-bandwidth `proxyUrl` |
| `GET` | `/api/streams/:id` | One stream by its channel number |
| `GET` | `/api/streams/proxy?url=...&referer=...` | Playlist-only proxy. Fetches the m3u8 with the required Referer, rewrites segment URLs to the origin CDN. |
| `GET` | `/api/streams/refresh` | Clears the 1-hour cache and forces a re-scrape |
| `GET` | `/api/categories` | Distinct sport categories |
| `GET` | `/api/streams.m3u` | M3U playlist of `proxyUrl`s (VLC / Kodi / IPTV) |

### Query filters for `/api/streams`
- `category=soccer|basketball|baseball|hockey|fight|...`
- `status=LIVE|UPCOMING`
- `hasStream=true|false` — only streams whose HLS URL was verified

### Example response

```json
{
  "success": true,
  "scrapedAt": "2026-04-21T16:00:35.659Z",
  "totalMatches": 60,
  "workingStreams": 16,
  "streams": [
    {
      "id": 607,
      "matchName": "Cleveland Guardians vs Houston Astros",
      "category": "baseball",
      "status": "LIVE",
      "date": "2026-04-21",
      "time": "00:10",
      "fid": "mclevelandguardians",
      "hlsUrl": "https://n6.zohanayaan.com:1686/hls/mclevelandguardians.m3u8?md5=...&expires=...",
      "proxyUrl": "https://your-api.onrender.com/api/streams/proxy?url=...&referer=...",
      "referer": "https://exposestrat.com/",
      "streamReady": true
    }
  ]
}
```

You get two URLs per stream:

- **`proxyUrl`** — ready to play anywhere (browser, hls.js, VLC, mobile). The server attaches the required `Referer` header when fetching the playlist, then rewrites all segment URLs to the origin CDN. Segments stream directly from the CDN, so bandwidth through your server stays at a few KB per playlist refresh (~every 4 s).
- **`hlsUrl`** — the raw origin m3u8. Only works in players that can set a custom `Referer` (VLC, ffmpeg, mpv, native mobile apps). Browsers cannot.

For a browser frontend, always use `proxyUrl`.

---

## Local development

Requires **Node.js 20+** and **pnpm 10+**.

```bash
# 1. Install dependencies (from repo root)
corepack enable
pnpm install

# 2. Start the API
PORT=8080 pnpm --filter @workspace/api-server dev

# 3. Hit it
curl http://localhost:8080/api/healthz
curl http://localhost:8080/api/streams?status=LIVE
```

Scripts (inside `artifacts/api-server`):
- `pnpm --filter @workspace/api-server dev` — build + run
- `pnpm --filter @workspace/api-server build` — esbuild bundle into `dist/`
- `pnpm --filter @workspace/api-server start` — run the built bundle
- `pnpm --filter @workspace/api-server typecheck` — TypeScript check

---

## Deploy to Render

The repo ships a `render.yaml` blueprint and a `Dockerfile`. Render will use Docker automatically, so there is **nothing to configure in the dashboard**.

### One-click style setup
1. Push this repo to GitHub.
2. In Render, click **New → Blueprint**, point it at your repo.
3. Render detects `render.yaml` and provisions a Docker web service.
4. Wait for the build to finish. Your API is live at `https://<service-name>.onrender.com/api/healthz`.

### Manual setup (no `render.yaml`)
If you prefer to click through the UI:
- **New → Web Service → Build from a Git repo**
- **Language / Runtime**: `Docker`
- **Dockerfile path**: `./Dockerfile`
- **Health check path**: `/api/healthz`
- **Environment variables**: `NODE_ENV=production`, `PORT=8080`

That is the whole list. Render handles PORT binding automatically (`$PORT` env var), and the Dockerfile respects it.

---

## Deploy to Railway

The repo ships a `railway.toml` that tells Railway to use the Dockerfile.

1. Install the Railway CLI or use the dashboard.
2. Dashboard: **New Project → Deploy from GitHub repo** → pick this repo.
3. Railway reads `railway.toml`, builds from `Dockerfile`, and exposes `$PORT`.
4. Health check lives at `/api/healthz`.

CLI:
```bash
npm i -g @railway/cli
railway login
railway init
railway up
```

---

## Deploy to Fly.io

The repo ships a `fly.toml`.

```bash
# 1. Install flyctl: https://fly.io/docs/hands-on/install-flyctl/
fly auth login

# 2. Create the app (change the name in fly.toml first if taken)
fly launch --no-deploy --copy-config

# 3. Deploy
fly deploy
```

The app runs on a shared-cpu / 512 MB VM, auto-stops when idle (free-tier friendly), and auto-starts on the first request. Health checks hit `/api/healthz`.

---

## Deploy to a VPS (Docker)

Any Linux box with Docker works.

```bash
# 1. Clone the repo
git clone https://github.com/<you>/<this-repo>.git
cd <this-repo>

# 2. Build the image
docker build -t embedhd-stream-api .

# 3. Run it
docker run -d \
  --name embedhd-stream-api \
  -p 8080:8080 \
  -e NODE_ENV=production \
  -e PORT=8080 \
  --restart unless-stopped \
  embedhd-stream-api

# 4. Verify
curl http://localhost:8080/api/healthz
```

### Running behind nginx

```nginx
server {
    listen 80;
    server_name api.example.com;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

### Without Docker (bare Node on a VPS)

```bash
corepack enable
pnpm install --frozen-lockfile --filter @workspace/api-server...
pnpm --filter @workspace/api-server build

# Run under systemd, pm2, or nohup
PORT=8080 NODE_ENV=production \
  node --enable-source-maps artifacts/api-server/dist/index.mjs
```

---

## Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | *required* | Port the HTTP server binds to. Render/Railway/Fly set this automatically. |
| `NODE_ENV` | `development` | Set to `production` in prod. |
| `ALLOWED_ORIGINS` | *(unset = allow all)* | Comma-separated list of hostnames allowed by CORS, e.g. `example.com,www.example.com`. |

---

## Playing the stream from a frontend

Because the API only returns the **direct** origin `.m3u8`, your player must either:

1. Send a `Referer: https://exposestrat.com/` header (native apps, VLC, ffmpeg, mobile players).
2. Or run its own tiny proxy (browsers can't set `Referer` on fetch requests).

### VLC / ffmpeg / mpv

```bash
# VLC
vlc --http-referrer="https://exposestrat.com/" "<hlsUrl>"

# ffmpeg / ffplay
ffplay -headers "Referer: https://exposestrat.com/" "<hlsUrl>"

# mpv
mpv --referrer="https://exposestrat.com/" "<hlsUrl>"
```

### IPTV apps
Use `/api/streams.m3u`. The playlist already embeds `#EXTVLCOPT:http-referrer=...` and a browser-like user-agent so VLC/Kodi/Tivimate play each entry correctly.

### Browser (hls.js)
Feed `proxyUrl` directly into hls.js. No extra setup needed.

```html
<script src="https://cdn.jsdelivr.net/npm/hls.js@latest"></script>
<video id="v" controls autoplay playsinline></video>
<script>
  const res = await fetch("https://your-api.onrender.com/api/streams?hasStream=true");
  const { streams } = await res.json();
  const hls = new Hls();
  hls.loadSource(streams[0].proxyUrl);
  hls.attachMedia(document.getElementById("v"));
</script>
```

---

## How the scrape works

```
embedhd.org  (HTML schedule)
    │
    ├── GET /source/fetch.php?hd={channelNumber}   → fid (e.g. "mclevelandguardians")
    │
    ├── GET exposestrat.com/maestrohd1.php?player=desktop&live={fid}
    │                                              → obfuscated JS, contains m3u8 URL
    │
    └── GET {m3u8}  (verify #EXTM3U)               → streamReady: true
```

HLS tokens expire ~30–60 min. The response is cached in memory for 1 hour; a scheduler re-scrapes automatically and `/api/streams/refresh` forces an immediate refresh.

---

## License

MIT
