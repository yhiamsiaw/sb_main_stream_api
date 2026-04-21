# Deploying to Namecheap cPanel (Node.js App)

## Requirements
- Namecheap Shared Hosting with Node.js support (Node.js 18+)
- The `cpanel.zip` file from this project

---

## Step 1 — Upload ONLY the `sports-stream-api` folder

1. Extract `cpanel.zip` on your computer — you get a folder called `sports-stream-api/`
2. Log into cPanel → **File Manager**
3. Navigate to your home directory (e.g. `/home/yourusername/`)
4. Upload the entire `sports-stream-api/` folder here (or use FTP/SFTP)

> ⚠️ Upload ONLY the `sports-stream-api/` folder — NOT the full project zip.
> Running `npm install` anywhere else will fail with `workspace:*` errors.

---

## Step 2 — Create the Node.js App in cPanel

1. In cPanel, open **"Setup Node.js App"**
2. Click **Create Application**
3. Fill in these settings exactly:

   | Setting | Value |
   |---|---|
   | Node.js version | **18** or higher |
   | Application mode | **Production** |
   | Application root | `sports-stream-api` |
   | Application URL | your domain (e.g. `sportsbite.online`) |
   | **Application startup file** | **`server.js`** |

   > ⚠️ The startup file MUST be `server.js`. Do NOT use `index.js`, `app.js`, or `dist/index.mjs`.

4. Click **Create**

---

## Step 3 — Set environment variables

In the Node.js App panel, find the **Environment Variables** section and add:

| Name | Value |
|---|---|
| `PUBLIC_DOMAIN` | `yourdomain.com` (no `https://`) |
| `SCRAPER_PROXY` | your residential proxy URL (see note below) |
| `ALLOWED_ORIGINS` | `yourdomain.com` (optional, leave empty for open access) |

> ⚠️ Do NOT manually add `PORT`. Namecheap injects it automatically. Adding it yourself causes the 503 error.

---

## Step 4 — Install dependencies

In the Node.js App panel, click **"Run NPM Install"** button.

This must be done from INSIDE the `sports-stream-api/` application root. If the button isn't available, use the Terminal in cPanel:

```bash
cd ~/sports-stream-api
npm install
```

---

## Step 5 — Start the app

Click **Start** in the Node.js App panel. Visit your domain — you should see the API documentation page.

Test the health check:
```
https://yourdomain.com/api/healthz
```

---

## Common Errors

### 503 Service Unavailable
**Cause:** Wrong startup file or PORT set manually.
- Startup file must be `server.js` (not `dist/index.mjs` or `index.js`)
- Delete `PORT` from environment variables — Namecheap sets it automatically

### `npm error workspace:*`
**Cause:** You ran `npm install` in the wrong directory (the full project root).
- Always run `npm install` from inside `sports-stream-api/` only
- Use cPanel's "Run NPM Install" button when the Application Root is set to `sports-stream-api`

### `proxyUrl` is null for all streams
**Cause:** Namecheap's shared hosting IP is blocked by embedhd.org and zohanayaan.com. Datacenter IPs are blocked to prevent automated scraping.

**Fix:** Use a residential proxy via the `SCRAPER_PROXY` environment variable:

```
SCRAPER_PROXY=http://username:password@proxy-host:port
```

Recommended cheap providers:
- **Webshare.io** — has a free tier, works for this use case → https://webshare.io
- **Smartproxy** — ~$7/mo for residential IPs → https://smartproxy.com
- **Oxylabs** → https://oxylabs.io

Once configured, restart the Node.js app and hit `/api/streams/refresh` to trigger a fresh scrape through the proxy.

---

## API Endpoints

| Endpoint | Description |
|---|---|
| `GET /api/streams` | All matches (live + upcoming) |
| `GET /api/streams?hasStream=true` | Only matches with verified HLS streams |
| `GET /api/streams?status=LIVE` | Live matches only |
| `GET /api/streams?category=soccer` | Filter by sport |
| `GET /api/streams/:id` | Single stream by channel ID |
| `GET /api/streams/refresh` | Force re-scrape |
| `GET /api/streams/proxy?url=HLS_URL` | CORS m3u8 proxy |
| `GET /api/streams/segment?url=TS_URL` | Segment proxy |
| `GET /api/categories` | Sport categories |
| `GET /api/streams.m3u` | IPTV M3U playlist |
| `GET /api/healthz` | Health check |
