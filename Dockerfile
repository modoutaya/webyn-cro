# syntax=docker/dockerfile:1

# Shared base image: Node 26 (LTS) + pnpm, non-root "node" user.
FROM node:26-bookworm-slim AS base
RUN npm install -g pnpm@10.28.0
WORKDIR /app
RUN chown node:node /app
USER node

# Dependencies: only manifests are copied, to benefit from the Docker layer cache.
FROM base AS deps
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node packages/shared/package.json packages/shared/
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN pnpm install --frozen-lockfile

# API: installs Chromium and its system dependencies at the exact version of the playwright package.
FROM deps AS api
USER root
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN pnpm --filter @webyn-cro/api exec playwright install --with-deps chromium \
  && rm -rf /var/lib/apt/lists/*
USER node
COPY --chown=node:node . .
EXPOSE 3000
CMD ["pnpm", "--filter", "@webyn-cro/api", "dev"]

# Front end: Vite dev server.
FROM deps AS web
COPY --chown=node:node . .
EXPOSE 5173
CMD ["pnpm", "--filter", "@webyn-cro/web", "dev"]
