# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally

## EmbedHD Stream Scraper

The API server includes a live sports HLS stream scraper targeting **embedhd.org**.

### How it works

1. Scrape match list from `embedhd.org` (plaintext table format)
2. For each match, `GET /source/fetch.php?hd={number}` to get `fid` (channel ID)
3. `GET exposestrat.com/maestrohd1.php?player=desktop&live={fid}` extracts HLS URL from obfuscated JS character array using `JSON.parse` on the bracketed array literal
4. Verify each HLS URL actually returns valid `#EXTM3U` content
5. Cache results for 5 minutes

### API Endpoints

All under `/api/`:

- `GET /api/healthz` — health check
- `GET /api/streams` — all verified working streams (JSON)
  - `?category=soccer|baseball|basketball|hockey|fight`
  - `?status=LIVE|UPCOMING`
- `GET /api/streams/:id` — single stream by HD channel number
- `GET /api/streams/refresh` — clear cache
- `GET /api/streams/proxy?url=URL&referer=URL` — CORS proxy for HLS streams
- `GET /api/categories` — available sport categories
- `GET /api/streams.m3u` — M3U playlist download (`?category=...`)

### Key Files

- `artifacts/api-server/src/lib/scraper.ts` — scraping + caching logic
- `artifacts/api-server/src/routes/streams.ts` — route handlers
- `README.md` — comprehensive deployment & usage guide

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
