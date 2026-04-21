import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const ALLOWED_ORIGINS_RAW = process.env.ALLOWED_ORIGINS ?? "";
const ALLOWED_ORIGINS: string[] = ALLOWED_ORIGINS_RAW
  ? ALLOWED_ORIGINS_RAW.split(",").map((o) => o.trim()).filter(Boolean)
  : [];

function isHostAllowed(host: string): boolean {
  const h = host.toLowerCase();
  return ALLOWED_ORIGINS.some(
    (a) => h === a.toLowerCase() || h.endsWith(`.${a.toLowerCase()}`),
  );
}

function buildCorsOrigin() {
  if (ALLOWED_ORIGINS.length === 0) return "*";
  return (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) => {
    // Same-origin / non-browser requests have no Origin header — allow them.
    if (!origin) { cb(null, true); return; }
    try {
      const host = new URL(origin).hostname;
      // Cleanly omit the CORS header for disallowed origins (returns 200 but the browser blocks the response).
      // Avoids returning a 500 from cors() throwing.
      cb(null, isHostAllowed(host));
    } catch {
      cb(null, false);
    }
  };
}

logger.info(
  { allowedOrigins: ALLOWED_ORIGINS.length === 0 ? "*" : ALLOWED_ORIGINS, publicDomain: process.env.PUBLIC_DOMAIN ?? null },
  "CORS / domain configuration",
);

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return { id: req.id, method: req.method, url: req.url?.split("?")[0] };
      },
      res(res) {
        return { statusCode: res.statusCode };
      },
    },
  }),
);

app.use(
  cors({
    origin: buildCorsOrigin(),
    methods: ["GET", "HEAD", "OPTIONS"],
    allowedHeaders: ["*"],
    exposedHeaders: ["Content-Type", "Content-Length"],
  }),
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

export default app;
