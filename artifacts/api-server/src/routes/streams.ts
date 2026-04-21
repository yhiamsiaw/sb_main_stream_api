import { Router, type IRouter, type Request, type Response } from "express";
import https from "https";
import http from "http";
import { scrapeStreams, clearCache } from "../lib/scraper";
import { logger } from "../lib/logger";

const router: IRouter = Router();

const PUBLIC_DOMAIN = process.env.PUBLIC_DOMAIN;
const REPLIT_DOMAIN = process.env.REPLIT_DOMAINS?.split(",")[0];

const DEFAULT_REFERER = "https://exposestrat.com/";
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function getBaseUrl(req: Request): string {
  if (PUBLIC_DOMAIN) return `https://${PUBLIC_DOMAIN}`;
  if (REPLIT_DOMAIN) return `https://${REPLIT_DOMAIN}`;
  const proto = (req.get("x-forwarded-proto") ?? "https").split(",")[0].trim();
  const host = req.get("x-forwarded-host") ?? req.get("host") ?? "localhost";
  return `${proto}://${host}`;
}

function buildProxyUrl(baseUrl: string, hlsUrl: string, referer: string): string {
  return `${baseUrl}/api/streams/proxy?url=${encodeURIComponent(hlsUrl)}&referer=${encodeURIComponent(referer)}`;
}

function httpGet(
  url: string,
  headers: Record<string, string>,
  timeout = 15000,
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const mod = parsed.protocol === "https:" ? https : http;
    const req = mod.request(
      url,
      { method: "GET", headers, timeout },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 200,
            headers: res.headers as Record<string, string>,
            body: Buffer.concat(chunks).toString("utf-8"),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
    req.on("error", reject);
    req.end();
  });
}

// Rewrite playlist contents:
// - Any nested .m3u8 (variant / rendition playlists) → route back through this proxy so they also get the Referer header.
// - Any segment (.ts / .m4s / .key / .vtt / etc.) → rewrite to absolute origin URL so the player fetches it DIRECTLY from the CDN, bypassing our server.
function rewritePlaylist(
  content: string,
  playlistUrl: string,
  selfBase: string,
  referer: string,
): string {
  const base = new URL(playlistUrl);
  const dirBase = `${base.protocol}//${base.host}${base.pathname.substring(0, base.pathname.lastIndexOf("/") + 1)}`;

  const resolve = (ref: string): string => {
    if (/^https?:\/\//i.test(ref)) return ref;
    if (ref.startsWith("/")) return `${base.protocol}//${base.host}${ref}`;
    return new URL(ref, dirBase).href;
  };

  const rewriteUriAttr = (line: string): string =>
    line.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
      const abs = resolve(uri);
      if (abs.includes(".m3u8")) {
        return `URI="${buildProxyUrl(selfBase, abs, referer)}"`;
      }
      return `URI="${abs}"`;
    });

  return content
    .split("\n")
    .map((rawLine) => {
      const line = rawLine.replace(/\r$/, "");
      const trimmed = line.trim();
      if (!trimmed) return line;

      // Tag lines — only rewrite embedded URI="..." (e.g. EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA).
      if (trimmed.startsWith("#")) {
        if (line.includes('URI="')) return rewriteUriAttr(line);
        return line;
      }

      // Content lines: either a nested playlist or a segment.
      const abs = resolve(trimmed);
      if (abs.includes(".m3u8")) {
        return buildProxyUrl(selfBase, abs, referer);
      }
      return abs;
    })
    .join("\n");
}

router.get("/streams", async (req: Request, res: Response) => {
  try {
    const baseUrl = getBaseUrl(req);
    const result = await scrapeStreams();

    const category = req.query.category as string | undefined;
    const status = req.query.status as string | undefined;
    const hasStream = req.query.hasStream as string | undefined;

    let streams = result.streams;
    if (category) streams = streams.filter((s) => s.category.toLowerCase() === category.toLowerCase());
    if (status) streams = streams.filter((s) => s.status.toLowerCase() === status.toLowerCase());
    if (hasStream === "true") streams = streams.filter((s) => s.streamReady);
    if (hasStream === "false") streams = streams.filter((s) => !s.streamReady);

    res.json({
      success: true,
      scrapedAt: result.scrapedAt,
      totalMatches: result.totalMatches,
      workingStreams: result.workingStreams,
      streams: streams.map((s) => ({
        id: s.hdNumber,
        matchName: s.matchName,
        category: s.category,
        status: s.status,
        date: s.date,
        time: s.time,
        fid: s.fid,
        hlsUrl: s.hlsUrl,
        proxyUrl: s.hlsUrl ? buildProxyUrl(baseUrl, s.hlsUrl, DEFAULT_REFERER) : null,
        referer: s.hlsUrl ? DEFAULT_REFERER : null,
        streamReady: s.streamReady,
      })),
    });
  } catch (err) {
    logger.error({ err }, "Failed to fetch streams");
    res.status(500).json({ success: false, error: "Failed to scrape streams." });
  }
});

router.get("/streams/refresh", (_req: Request, res: Response) => {
  clearCache();
  res.json({ success: true, message: "Cache cleared. Next request will re-scrape." });
});

// Parse ?url= and ?referer= from the raw URL even if the caller forgot to
// percent-encode the inner query string (e.g. ?url=https://x.m3u8?md5=A&expires=B&referer=C).
function extractProxyParams(rawUrl: string): { url: string | null; referer: string } {
  const qIdx = rawUrl.indexOf("?");
  if (qIdx === -1) return { url: null, referer: DEFAULT_REFERER };
  const qs = rawUrl.substring(qIdx + 1);

  const urlMatch = qs.match(/(?:^|&)url=(.+?)(?:&referer=|$)/);
  const refMatch = qs.match(/(?:^|&)referer=(.+?)(?:&|$)/);

  let url: string | null = null;
  if (urlMatch) {
    let v = urlMatch[1];
    try { v = decodeURIComponent(v); } catch { /* keep raw */ }
    url = v;
  }

  let referer = DEFAULT_REFERER;
  if (refMatch) {
    let v = refMatch[1];
    try { v = decodeURIComponent(v); } catch { /* keep raw */ }
    referer = v;
  }

  return { url, referer };
}

router.get("/streams/proxy", async (req: Request, res: Response) => {
  const { url: targetUrl, referer } = extractProxyParams(req.originalUrl);
  if (!targetUrl) { res.status(400).json({ error: "Missing url" }); return; }

  let parsed: URL;
  try { parsed = new URL(targetUrl); } catch { res.status(400).json({ error: "Invalid URL" }); return; }

  if (!targetUrl.includes(".m3u8")) {
    res.status(400).json({ error: "This proxy only forwards .m3u8 playlists. Segments load directly from the CDN." });
    return;
  }

  try {
    const result = await httpGet(targetUrl, {
      "User-Agent": DEFAULT_UA,
      Referer: referer,
      Origin: new URL(referer).origin,
      Accept: "*/*",
    });

    const selfBase = getBaseUrl(req);
    const rewritten = rewritePlaylist(result.body, parsed.href, selfBase, referer);

    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Cache-Control", "no-cache, no-store");
    res.status(result.status).send(rewritten);
  } catch (err) {
    logger.warn({ err, targetUrl }, "m3u8 proxy error");
    if (!res.headersSent) res.status(502).json({ error: "Proxy error" });
  }
});

router.get("/streams/:id", async (req: Request, res: Response) => {
  try {
    const hdNumber = parseInt(req.params.id, 10);
    if (isNaN(hdNumber)) { res.status(400).json({ success: false, error: "Invalid stream ID" }); return; }

    const baseUrl = getBaseUrl(req);
    const result = await scrapeStreams();
    const stream = result.streams.find((s) => s.hdNumber === hdNumber);

    if (!stream) { res.status(404).json({ success: false, error: "Stream not found" }); return; }

    res.json({
      success: true,
      stream: {
        id: stream.hdNumber,
        matchName: stream.matchName,
        category: stream.category,
        status: stream.status,
        date: stream.date,
        time: stream.time,
        fid: stream.fid,
        hlsUrl: stream.hlsUrl,
        proxyUrl: stream.hlsUrl ? buildProxyUrl(baseUrl, stream.hlsUrl, DEFAULT_REFERER) : null,
        referer: stream.hlsUrl ? DEFAULT_REFERER : null,
        streamReady: stream.streamReady,
      },
    });
  } catch (err) {
    logger.error({ err }, "Failed to fetch stream by id");
    res.status(500).json({ success: false, error: "Internal server error" });
  }
});

router.get("/categories", async (_req: Request, res: Response) => {
  try {
    const result = await scrapeStreams();
    const categories = [...new Set(result.streams.map((s) => s.category))].sort();
    res.json({ success: true, categories });
  } catch (err) {
    logger.error({ err }, "Failed to fetch categories");
    res.status(500).json({ success: false, error: "Internal server error" });
  }
});

router.get("/streams.m3u", async (req: Request, res: Response) => {
  try {
    const baseUrl = getBaseUrl(req);
    const result = await scrapeStreams();
    const category = req.query.category as string | undefined;
    let streams = result.streams;
    if (category) streams = streams.filter((s) => s.category.toLowerCase() === category.toLowerCase());

    res.setHeader("Content-Type", "application/x-mpegurl");
    res.setHeader("Content-Disposition", "attachment; filename=streams.m3u");

    let m3u = "#EXTM3U\n";
    for (const s of streams) {
      if (!s.hlsUrl) continue;
      const proxied = buildProxyUrl(baseUrl, s.hlsUrl, DEFAULT_REFERER);
      m3u += `#EXTINF:-1 tvg-name="${s.matchName}" group-title="${s.category}" tvg-id="${s.fid ?? s.hdNumber}",${s.matchName} [${s.status}]\n`;
      m3u += `${proxied}\n`;
    }
    res.send(m3u);
  } catch (err) {
    logger.error({ err }, "Failed to generate M3U playlist");
    res.status(500).send("Error generating playlist");
  }
});

export default router;
