import https from "https";
import http from "http";
import { logger } from "./logger";

const MAIN_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function fetch(
  url: string,
  options: { headers?: Record<string, string>; timeout?: number } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const mod = parsed.protocol === "https:" ? https : http;
    const req = mod.request(
      url,
      {
        method: "GET",
        headers: {
          "User-Agent": MAIN_UA,
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.5",
          ...options.headers,
        },
        timeout: options.timeout ?? 15000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => {
      req.destroy();
      reject(new Error(`Request timeout: ${url}`));
    });
    req.on("error", reject);
    req.end();
  });
}

export interface MatchEntry {
  date: string;
  time: string;
  status: string;
  matchName: string;
  category: string;
  hdNumber: number;
}

export interface StreamEntry extends MatchEntry {
  fid: string | null;
  hlsUrl: string | null;
  streamReady: boolean;
}

export interface FetchResult {
  streams: StreamEntry[];
  scrapedAt: string;
  totalMatches: number;
  workingStreams: number;
}

function parseMainPage(html: string): MatchEntry[] {
  const matches: MatchEntry[] = [];
  const lines = html.split("\n");
  // Match table data rows — match name uses [\s\S]+? to handle unicode/accents
  const dataLineRegex =
    /^\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*(\d{2}:\d{2})\s*\|\s*(LIVE|UPCOMING)\s*\|\s*([\s\S]+?)\s*\|\s*(\w+)\s*\|\s*#(\d+)\s*\|/;

  const seen = new Set<string>();

  for (const line of lines) {
    const m = line.match(dataLineRegex);
    if (m) {
      // Deduplicate by date + time + hdNumber (same channel appearing on multiple days is a separate entry)
      const key = `${m[1]}_${m[2]}_${m[6]}`;
      if (seen.has(key)) continue;
      seen.add(key);

      matches.push({
        date: m[1],
        time: m[2],
        status: m[3],
        matchName: m[4].trim(),
        category: m[5].trim().toLowerCase(),
        hdNumber: parseInt(m[6], 10),
      });
    }
  }
  return matches;
}

async function getFid(hdNumber: number): Promise<string | null> {
  try {
    const url = `https://embedhd.org/source/fetch.php?hd=${hdNumber}`;
    const html = await fetch(url, {
      headers: {
        Referer: "https://embedhd.org/",
        Origin: "https://embedhd.org",
      },
    });
    const m = html.match(/fid="([^"]+)"/);
    return m ? m[1] : null;
  } catch (err) {
    logger.warn({ hdNumber, err }, "Failed to get fid");
    return null;
  }
}

function extractHlsFromJsArray(js: string): string | null {
  const joinIdx = js.indexOf('.join("")');
  if (joinIdx === -1) return null;

  const blockStart = js.lastIndexOf("return([", joinIdx);
  if (blockStart === -1) return null;

  const arrayStart = blockStart + 7;
  const rawSection = js.substring(arrayStart, joinIdx + 10);

  let depth = 0;
  let start = -1;
  let end = -1;
  for (let i = 0; i < rawSection.length; i++) {
    if (rawSection[i] === "[") {
      depth++;
      if (depth === 1) start = i;
    } else if (rawSection[i] === "]") {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }

  if (start === -1 || end === -1) return null;

  const cleanArray = rawSection.substring(start, end);
  try {
    const arr = JSON.parse(cleanArray) as string[];
    const baseUrl = arr.join("");
    if (!baseUrl.includes("m3u8")) return null;
    return baseUrl;
  } catch {
    return null;
  }
}

async function getHlsUrl(fid: string): Promise<string | null> {
  try {
    const url = `https://exposestrat.com/maestrohd1.php?player=desktop&live=${fid}`;
    const html = await fetch(url, {
      headers: {
        Referer: "https://embedhd.org/",
        Origin: "https://embedhd.org",
      },
    });

    const hlsUrl = extractHlsFromJsArray(html);
    if (hlsUrl && hlsUrl.startsWith("https://") && hlsUrl.includes("m3u8")) {
      return hlsUrl;
    }
    return null;
  } catch (err) {
    logger.warn({ fid, err }, "Failed to get HLS URL");
    return null;
  }
}

async function verifyHlsUrl(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      headers: {
        Referer: "https://exposestrat.com/",
        Origin: "https://exposestrat.com",
      },
      timeout: 10000,
    });
    return (
      response.includes("#EXTM3U") ||
      response.includes("#EXT-X-") ||
      response.includes(".ts")
    );
  } catch {
    return false;
  }
}

// Cache fid lookups per hdNumber so duplicate channels (same #N on multiple dates) only hit fetch.php once
const fidCache = new Map<number, string | null>();

async function getCachedFid(hdNumber: number): Promise<string | null> {
  if (fidCache.has(hdNumber)) return fidCache.get(hdNumber)!;
  const fid = await getFid(hdNumber);
  fidCache.set(hdNumber, fid);
  return fid;
}

async function processMatch(match: MatchEntry): Promise<StreamEntry> {
  const base: StreamEntry = {
    ...match,
    fid: null,
    hlsUrl: null,
    streamReady: false,
  };

  try {
    const fid = await getCachedFid(match.hdNumber);
    if (!fid) return base;

    base.fid = fid;

    const hlsUrl = await getHlsUrl(fid);
    if (!hlsUrl) return base;

    const streamReady = await verifyHlsUrl(hlsUrl);

    base.hlsUrl = hlsUrl;
    base.streamReady = streamReady;

    return base;
  } catch (err) {
    logger.warn({ hdNumber: match.hdNumber, err }, "Failed to process match");
    return base;
  }
}

async function processMatchesInBatches(
  matches: MatchEntry[],
  batchSize = 5,
): Promise<StreamEntry[]> {
  const results: StreamEntry[] = [];
  for (let i = 0; i < matches.length; i += batchSize) {
    const batch = matches.slice(i, i + batchSize);
    const batchResults = await Promise.all(batch.map((m) => processMatch(m)));
    results.push(...batchResults);
  }
  return results;
}

let cache: FetchResult | null = null;
let cacheTime = 0;
const CACHE_TTL = 60 * 60 * 1000;

let schedulerInterval: ReturnType<typeof setInterval> | null = null;

export async function scrapeStreams(): Promise<FetchResult> {
  const now = Date.now();
  if (cache && now - cacheTime < CACHE_TTL) {
    return cache;
  }

  // Clear fid cache on each scrape so stale channel→fid mappings don't persist
  fidCache.clear();

  logger.info("Starting stream scrape from embedhd.org");

  const mainHtml = await fetch("https://embedhd.org", {
    headers: { Referer: "https://embedhd.org/" },
  });

  const matches = parseMainPage(mainHtml);
  logger.info({ count: matches.length }, "Parsed matches from main page");

  // Process LIVE matches first, then UPCOMING — all are included in output
  const ordered = [
    ...matches.filter((m) => m.status === "LIVE"),
    ...matches.filter((m) => m.status === "UPCOMING"),
  ];

  const streams = await processMatchesInBatches(ordered, 5);
  const workingStreams = streams.filter((s) => s.streamReady).length;

  const result: FetchResult = {
    streams,
    scrapedAt: new Date().toISOString(),
    totalMatches: matches.length,
    workingStreams,
  };

  cache = result;
  cacheTime = now;
  logger.info(
    { working: workingStreams, total: matches.length },
    "Scrape complete",
  );

  return result;
}

export function clearCache(): void {
  cache = null;
  cacheTime = 0;
  fidCache.clear();
}

export function startAutoScrapeScheduler(): void {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
  }

  logger.info({ intervalMs: CACHE_TTL }, "Auto-scrape scheduler started (every 1 hour)");

  schedulerInterval = setInterval(async () => {
    logger.info("Auto-scrape: clearing cache and re-scraping...");
    clearCache();
    try {
      await scrapeStreams();
      logger.info("Auto-scrape: completed successfully");
    } catch (err) {
      logger.error({ err }, "Auto-scrape: failed");
    }
  }, CACHE_TTL);

  if (schedulerInterval.unref) {
    schedulerInterval.unref();
  }
}
