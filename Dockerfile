FROM node:24-alpine AS builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.26.1 --activate

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json tsconfig.json ./
COPY artifacts/api-server/package.json ./artifacts/api-server/
COPY lib ./lib
COPY scripts ./scripts

RUN pnpm install --frozen-lockfile --filter @workspace/api-server...

COPY artifacts/api-server ./artifacts/api-server

RUN pnpm --filter @workspace/api-server run build

FROM node:24-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/artifacts/api-server/dist ./dist

EXPOSE 8080
ENV PORT=8080

CMD ["node", "--enable-source-maps", "./dist/index.mjs"]
