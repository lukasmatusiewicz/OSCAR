# Multi-stage production Dockerfile for OSCAR API server (Google Cloud Run)

# Stage 1: Install dependencies and verify TypeScript compilation
FROM node:24-slim AS builder

WORKDIR /app

# Copy manifests first for better layer caching
COPY package.json ./
COPY server/package.json server/package-lock.json ./server/
COPY shared/package.json ./shared/

RUN npm --prefix server ci

# Copy source and OpenAPI spec needed for typechecking and runtime
COPY shared/ ./shared/
COPY server/ ./server/
COPY docs/spec/openapi.yaml ./docs/spec/openapi.yaml

RUN npm --prefix shared run typecheck && npm --prefix server run build

# Stage 2: Minimal non-root runtime image
FROM node:24-slim AS runner

ENV NODE_ENV=production
ENV PORT=8080

WORKDIR /app

COPY --chown=node:node package.json ./
COPY --chown=node:node --from=builder /app/server/node_modules ./server/node_modules
COPY --chown=node:node --from=builder /app/server/package.json ./server/package.json
COPY --chown=node:node --from=builder /app/server/tsconfig.json ./server/tsconfig.json
COPY --chown=node:node --from=builder /app/server/src ./server/src
COPY --chown=node:node --from=builder /app/shared ./shared
COPY --chown=node:node --from=builder /app/docs/spec/openapi.yaml ./docs/spec/openapi.yaml

USER node

EXPOSE 8080

WORKDIR /app/server

# server/tsconfig.json uses noEmit: true; run via tsx CLI to preserve exact parity with `server/package.json` start script
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]
