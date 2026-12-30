# Multi-stage production Dockerfile for OSCAR API server (Google Cloud Run)
# Note: Base image uses node:24-slim; pin by SHA-256 digest when registry lookup is available in your CI/release pipeline.

# Stage 1: Install dependencies, typecheck, and compile TypeScript to dist/
FROM node:24-slim AS builder

WORKDIR /app

# Copy manifests first for better layer caching
COPY package.json ./
COPY server/package.json server/package-lock.json ./server/
COPY shared/package.json ./shared/

RUN npm --prefix server ci

# Copy source and OpenAPI spec needed for typechecking, compilation, and runtime
COPY shared/ ./shared/
COPY server/ ./server/
COPY docs/spec/openapi.yaml ./docs/spec/openapi.yaml

RUN npm --prefix shared run typecheck && npm --prefix server run build && npm --prefix server run build:dist

# Stage 2: Clean production-only dependencies (excludes tsx and all devDependencies)
FROM node:24-slim AS prod-deps

WORKDIR /app

COPY server/package.json server/package-lock.json ./server/

RUN npm --prefix server ci --omit=dev

# Stage 3: Minimal non-root runtime image
FROM node:24-slim AS runner

ENV NODE_ENV=production
ENV PORT=8080

WORKDIR /app

COPY --chown=node:node package.json ./
COPY --chown=node:node --from=prod-deps /app/server/node_modules ./server/node_modules
COPY --chown=node:node --from=builder /app/server/package.json ./server/package.json
COPY --chown=node:node --from=builder /app/server/dist ./server/dist
COPY --chown=node:node --from=builder /app/server/dist/shared/src ./server/node_modules/@oscar/shared
COPY --chown=node:node --from=builder /app/docs/spec/openapi.yaml ./docs/spec/openapi.yaml

RUN printf '{"name":"@oscar/shared","type":"module","exports":{".":"./index.js","./*":"./*.js"}}\n' \
    > /app/server/node_modules/@oscar/shared/package.json && \
  chown node:node /app/server/node_modules/@oscar/shared/package.json

USER node

EXPOSE 8080

WORKDIR /app/server

CMD ["node", "dist/server/src/index.js"]
