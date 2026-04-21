import { useEffect, useState } from "react";

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ?? "";
const apiUrl = (path: string) => `${API_BASE}${path}`;
const BASE = typeof window !== "undefined" ? window.location.origin : "";

interface Stream {
  id: number;
  matchName: string;
  category: string;
  status: string;
  date: string;
  time: string;
  fid: string | null;
  hlsUrl: string | null;
  proxyUrl: string | null;
  referer: string | null;
  streamReady: boolean;
}

interface StreamsResponse {
  success: boolean;
  scrapedAt: string;
  totalMatches: number;
  workingStreams: number;
  streams: Stream[];
}

const ENDPOINTS = [
  {
    method: "GET",
    path: "/api/streams",
    desc: "All matches scraped from embedhd.org — includes live and upcoming.",
    params: [
      { name: "category", example: "soccer", desc: "Filter by sport (soccer, baseball, basketball, hockey, fight)" },
      { name: "status", example: "LIVE", desc: "Filter by status: LIVE or UPCOMING" },
      { name: "hasStream", example: "true", desc: "true = only matches with a working stream" },
    ],
  },
  {
    method: "GET",
    path: "/api/streams/:id",
    desc: "Single match by its channel ID (HD number).",
    params: [],
  },
  {
    method: "GET",
    path: "/api/streams/refresh",
    desc: "Clear the cache and trigger a fresh scrape immediately.",
    params: [],
  },
  {
    method: "GET",
    path: "/api/streams/proxy",
    desc: "Low-bandwidth playlist proxy. Fetches the m3u8 with the required Referer header, rewrites segment URLs to point directly at the origin CDN. Only the playlist text passes through this server — segments stream directly from the CDN to the player.",
    params: [
      { name: "url", example: "https://…/stream.m3u8", desc: "The original HLS m3u8 URL (required)" },
      { name: "referer", example: "https://exposestrat.com/", desc: "Referer header to send upstream (defaults to exposestrat.com)" },
    ],
  },
  {
    method: "GET",
    path: "/api/categories",
    desc: "List of all sport categories currently in the schedule.",
    params: [],
  },
  {
    method: "GET",
    path: "/api/streams.m3u",
    desc: "M3U playlist of all streams. Compatible with VLC, Kodi, Jellyfin, and any IPTV player.",
    params: [
      { name: "category", example: "soccer", desc: "Filter playlist to one sport" },
    ],
  },
  {
    method: "GET",
    path: "/api/healthz",
    desc: "Health check. Returns { status: \"ok\" }.",
    params: [],
  },
];

const RESPONSE_SHAPE = `{
  "success": true,
  "scrapedAt": "2026-04-21T01:00:00.000Z",
  "totalMatches": 56,
  "workingStreams": 23,
  "streams": [
    {
      "id": 14,
      "matchName": "Brighton & Hove Albion vs Chelsea",
      "category": "soccer",
      "status": "LIVE",
      "date": "2026-04-21",
      "time": "21:00",
      "fid": "nbrighton",
      "hlsUrl": "https://n6.zohanayaan.com:1686/hls/nbrighton.m3u8?md5=…&expires=…",
      "proxyUrl": "https://yourdomain.com/api/streams/proxy?url=…&referer=…",
      "referer": "https://exposestrat.com/",
      "streamReady": true
    }
  ]
}`;

const ENV_VARS = [
  { name: "PORT", required: true, example: "8080", desc: "Port the server listens on. Render / Railway / Fly set this automatically." },
  { name: "PUBLIC_DOMAIN", required: false, example: "api.yourdomain.com", desc: "Your public hostname (no https://). When set, all proxyUrl values returned by /api/streams use this domain. Leave empty to auto-detect from the request host." },
  { name: "ALLOWED_ORIGINS", required: false, example: "yourdomain.com,other.com", desc: "Comma-separated list of hostnames allowed by CORS. Subdomains of each entry are also allowed (e.g. app.yourdomain.com). Leave empty to allow all origins." },
  { name: "NODE_ENV", required: false, example: "production", desc: "Set to production for production deployments." },
];

function Badge({ method }: { method: string }) {
  return (
    <span className="inline-block px-2 py-0.5 text-xs font-bold rounded font-mono bg-blue-600/20 text-blue-400 border border-blue-500/30">
      {method}
    </span>
  );
}

function StatusDot({ ok }: { ok: boolean | null }) {
  const color = ok === null ? "bg-white/20" : ok ? "bg-green-500" : "bg-red-500";
  return <span className={`inline-block w-2 h-2 rounded-full ${color}`} />;
}

function LiveData() {
  const [data, setData] = useState<StreamsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/streams"));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as StreamsResponse;
      setData(json);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await fetch(apiUrl("/api/streams/refresh"));
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  const live = data?.streams.filter((s) => s.status === "LIVE") ?? [];
  const upcoming = data?.streams.filter((s) => s.status === "UPCOMING") ?? [];
  const ready = data?.streams.filter((s) => s.streamReady) ?? [];

  return (
    <section id="live">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-white/30">Live data</h2>
        <div className="flex items-center gap-2 text-xs">
          <StatusDot ok={error ? false : data ? true : null} />
          <span className="text-white/40">
            {loading ? "loading…" : error ? "error" : data ? `synced ${new Date(data.scrapedAt).toLocaleTimeString()}` : ""}
          </span>
          <button
            onClick={refresh}
            disabled={refreshing}
            className="ml-2 text-xs text-white/40 hover:text-white px-3 py-1 border border-white/10 hover:border-white/25 rounded-lg transition-colors disabled:opacity-40"
          >
            {refreshing ? "refreshing…" : "refresh"}
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 text-xs text-red-300">
          Failed to reach API at <code className="text-red-200">{apiUrl("/api/streams")}</code>: {error}
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-4 gap-3 mb-4">
            {[
              { label: "Total matches", value: data.totalMatches },
              { label: "Working streams", value: data.workingStreams },
              { label: "Live now", value: live.length },
              { label: "Upcoming", value: upcoming.length },
            ].map((item) => (
              <div key={item.label} className="bg-[#0d1117] border border-white/8 rounded-xl p-3">
                <p className="text-xs text-white/30">{item.label}</p>
                <p className="text-lg font-semibold text-white mt-1">{item.value}</p>
              </div>
            ))}
          </div>

          <div className="bg-[#0d1117] border border-white/8 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-white/6 flex items-center justify-between">
              <span className="text-xs text-white/30 uppercase tracking-wider">
                Streams ({ready.length} ready · {data.streams.length} total)
              </span>
              <a
                href={apiUrl("/api/streams.m3u")}
                className="text-xs text-white/40 hover:text-white px-2 py-1 rounded border border-white/10 hover:border-white/25 transition-colors"
              >
                Download .m3u
              </a>
            </div>
            <div className="max-h-[480px] overflow-auto divide-y divide-white/5">
              {data.streams.length === 0 && (
                <div className="px-5 py-6 text-xs text-white/40">No matches found.</div>
              )}
              {data.streams.map((s, i) => (
                <div key={`${s.id}-${i}`} className="px-5 py-3 text-xs hover:bg-white/3">
                  <div className="flex items-center gap-3 mb-1.5">
                    <StatusDot ok={s.streamReady} />
                    <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${s.status === "LIVE" ? "bg-red-500/15 text-red-400 border border-red-500/30" : "bg-white/5 text-white/40 border border-white/10"}`}>
                      {s.status}
                    </span>
                    <span className="text-white/30 font-mono">{s.category}</span>
                    <span className="text-white/30">·</span>
                    <span className="text-white/85 truncate flex-1" title={s.matchName}>{s.matchName}</span>
                    <span className="text-white/30 font-mono shrink-0">#{s.id}</span>
                    <span className="text-white/30 font-mono shrink-0">{s.date} {s.time}</span>
                  </div>
                  {s.proxyUrl ? (
                    <div className="flex items-center gap-2 ml-5">
                      <code className="text-blue-400/70 font-mono truncate flex-1" title={s.proxyUrl}>{s.proxyUrl}</code>
                      <button
                        onClick={() => navigator.clipboard.writeText(s.proxyUrl ?? "")}
                        className="text-white/30 hover:text-white px-2 py-0.5 rounded border border-white/8 hover:border-white/20 text-[10px] transition-colors shrink-0"
                      >
                        Copy proxy
                      </button>
                      {s.hlsUrl && (
                        <button
                          onClick={() => navigator.clipboard.writeText(s.hlsUrl ?? "")}
                          className="text-white/30 hover:text-white px-2 py-0.5 rounded border border-white/8 hover:border-white/20 text-[10px] transition-colors shrink-0"
                        >
                          Copy HLS
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="ml-5 text-white/30 italic">stream not yet resolved</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export default function App() {
  const copy = (text: string) => navigator.clipboard.writeText(text);

  return (
    <div className="min-h-screen bg-[#080c12] text-white font-sans">
      <header className="border-b border-white/8 bg-[#0d1117]">
        <div className="max-w-4xl mx-auto px-6 py-5 flex items-center gap-4">
          <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-base shrink-0">S</div>
          <div>
            <h1 className="text-base font-bold text-white leading-none">Sports Stream API</h1>
            <p className="text-xs text-white/35 mt-1">Live HLS streams scraped from embedhd.org · Auto-refreshes every hour</p>
          </div>
          <div className="ml-auto flex gap-2">
            <a href={apiUrl("/api/healthz")} target="_blank" className="text-xs text-white/40 hover:text-white px-3 py-1.5 border border-white/10 hover:border-white/25 rounded-lg transition-colors">Health</a>
            <a href={apiUrl("/api/streams.m3u")} className="text-xs text-white/40 hover:text-white px-3 py-1.5 border border-white/10 hover:border-white/25 rounded-lg transition-colors">M3U</a>
          </div>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-6 py-10 space-y-14">

        <LiveData />

        {/* About */}
        <section id="about">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-white/30 mb-4">About</h2>
          <div className="bg-[#0d1117] border border-white/8 rounded-xl p-6 space-y-3">
            <p className="text-sm text-white/70 leading-relaxed">
              This API scrapes <span className="text-white font-medium">embedhd.org</span> for live and upcoming sports matches, extracts the real HLS stream URLs, verifies each stream is active, and exposes them as JSON.
            </p>
            <p className="text-sm text-white/70 leading-relaxed">
              <span className="text-white font-medium">Low-bandwidth design:</span> the playlist proxy only forwards the small <code className="text-blue-400 text-xs">.m3u8</code> text (a few KB per request) so the required <code className="text-blue-400 text-xs">Referer</code> header can be attached. Video segments stream <span className="text-white">directly from the origin CDN</span> — they never pass through this server. Safe for free-tier hosting.
            </p>
            <div className="mt-4 grid grid-cols-3 gap-3">
              {[
                { label: "Scrape source", value: "embedhd.org" },
                { label: "Server bandwidth", value: "playlist only" },
                { label: "Cache TTL", value: "1 hour" },
              ].map((item) => (
                <div key={item.label} className="bg-white/4 rounded-lg p-3">
                  <p className="text-xs text-white/30">{item.label}</p>
                  <p className="text-sm font-medium text-white mt-0.5">{item.value}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Endpoints */}
        <section id="endpoints">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-white/30 mb-4">API Endpoints</h2>
          <div className="space-y-3">
            {ENDPOINTS.map((ep) => {
              const url = `${BASE}${apiUrl(ep.path.replace(":id", "14"))}`;
              const isClickable = !ep.path.includes(":id") && !ep.path.includes("proxy");
              return (
                <div key={ep.path} className="bg-[#0d1117] border border-white/8 rounded-xl overflow-hidden">
                  <div
                    className={`flex items-start gap-3 px-5 py-4 ${isClickable ? "cursor-pointer hover:bg-white/3 transition-colors" : ""}`}
                    onClick={() => isClickable && window.open(apiUrl(ep.path), "_blank")}
                  >
                    <Badge method={ep.method} />
                    <div className="flex-1 min-w-0">
                      <code className="text-sm text-white/85 font-mono">{ep.path}</code>
                      <p className="text-xs text-white/40 mt-1 leading-relaxed">{ep.desc}</p>
                    </div>
                    <button
                      onClick={(e) => { e.stopPropagation(); copy(url); }}
                      className="shrink-0 text-xs text-white/25 hover:text-white/60 px-2 py-1 rounded border border-white/8 hover:border-white/20 transition-colors"
                      title="Copy URL"
                    >
                      Copy
                    </button>
                  </div>
                  {ep.params.length > 0 && (
                    <div className="border-t border-white/6 px-5 py-3 bg-black/20">
                      <p className="text-xs text-white/25 mb-2 uppercase tracking-wider">Query params</p>
                      <div className="space-y-1.5">
                        {ep.params.map((p) => (
                          <div key={p.name} className="flex items-start gap-2 text-xs">
                            <code className="text-yellow-400/80 font-mono w-28 shrink-0">{p.name}</code>
                            <code className="text-white/30 font-mono w-36 shrink-0">{p.example}</code>
                            <span className="text-white/35">{p.desc}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Response shape */}
        <section id="docs">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-white/30 mb-4">Response Format</h2>
          <div className="bg-[#0d1117] border border-white/8 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3 border-b border-white/6">
              <span className="text-xs text-white/30">GET /api/streams response shape</span>
              <button onClick={() => copy(RESPONSE_SHAPE)} className="text-xs text-white/25 hover:text-white/60 px-2 py-1 rounded border border-white/8 hover:border-white/20 transition-colors">Copy</button>
            </div>
            <pre className="px-5 py-4 text-xs text-green-400/80 font-mono overflow-auto leading-relaxed">{RESPONSE_SHAPE}</pre>
          </div>

          <div className="mt-4 bg-[#0d1117] border border-white/8 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-white/6">
              <span className="text-xs text-white/30">Stream object fields</span>
            </div>
            <div className="divide-y divide-white/5">
              {[
                { field: "id", type: "number", desc: "Channel / HD number from embedhd.org" },
                { field: "matchName", type: "string", desc: "Full match title" },
                { field: "category", type: "string", desc: "Sport: soccer · baseball · basketball · hockey · fight" },
                { field: "status", type: "string", desc: "LIVE or UPCOMING" },
                { field: "date", type: "string", desc: "Match date in YYYY-MM-DD format" },
                { field: "time", type: "string", desc: "Match time in HH:MM (UTC)" },
                { field: "fid", type: "string | null", desc: "Internal stream fid used by the source player" },
                { field: "hlsUrl", type: "string | null", desc: "Direct origin m3u8 URL. Requires Referer header to play (VLC / ffmpeg / native players)." },
                { field: "proxyUrl", type: "string | null", desc: "Browser-ready URL. Plug into hls.js or any web player. Bandwidth-efficient: only the playlist passes through the server." },
                { field: "referer", type: "string | null", desc: "Referer header value to use when fetching hlsUrl directly." },
                { field: "streamReady", type: "boolean", desc: "true when the HLS stream is verified and actively serving segments" },
              ].map((row) => (
                <div key={row.field} className="flex items-start gap-3 px-5 py-3 text-xs">
                  <code className="text-blue-400 font-mono w-28 shrink-0">{row.field}</code>
                  <code className="text-yellow-400/70 font-mono w-32 shrink-0">{row.type}</code>
                  <span className="text-white/40">{row.desc}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Environment variables */}
        <section id="config">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-white/30 mb-4">Configuration</h2>
          <div className="bg-[#0d1117] border border-white/8 rounded-xl overflow-hidden">
            <div className="divide-y divide-white/5">
              {ENV_VARS.map((v) => (
                <div key={v.name} className="px-5 py-4 text-xs">
                  <div className="flex items-center gap-2 mb-1">
                    <code className="text-green-400 font-mono">{v.name}</code>
                    {v.required
                      ? <span className="px-1.5 py-0.5 rounded text-red-400 bg-red-500/10 border border-red-500/20 text-xs">required</span>
                      : <span className="px-1.5 py-0.5 rounded text-white/30 bg-white/5 border border-white/10 text-xs">optional</span>
                    }
                  </div>
                  <p className="text-white/40 leading-relaxed">{v.desc}</p>
                  <code className="text-white/25 mt-1 block">{v.name}={v.example}</code>
                </div>
              ))}
            </div>
          </div>
        </section>

      </div>

      <footer className="border-t border-white/6 mt-10">
        <div className="max-w-4xl mx-auto px-6 py-5">
          <p className="text-xs text-white/20">Sports Stream API · embedhd.org scraper · Auto-refresh every 1 hour</p>
        </div>
      </footer>
    </div>
  );
}
