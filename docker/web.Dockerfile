# syntax=docker/dockerfile:1.7
# Build context = repo root. Builds `apps/web` (Next.js, `output: 'standalone'`) and runs its server.js.
#   docker build -f docker/web.Dockerfile -t web:local .     (uv run poe docker:build:web)
#
# Runtime env — server-only, read per request (not baked in; .dockerignore keeps .env* files out):
#   AGENT_BACKEND=fastapi            call the API server-to-server (the browser only talks to this server)
#   AGENT_API_URL=http://api:3000    API base URL on the private network
#   AGENT_API_TOKEN=<secret>         same value as the API's API_TOKEN
#   AGENT_ALLOWED_HOSTS=app.example.com   public host names of this app (localhost is always allowed)
# AGENT_BACKEND=demo serves a built-in scripted stream (no model, no API). NEXT_PUBLIC_* are inlined at
# build time and this image builds with their defaults (same-origin /api/ag-ui).

FROM node:24-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo

# Same pnpm as apps/web/package.json#packageManager and CI.
RUN corepack enable && corepack prepare pnpm@11.5.2 --activate

# Dependencies first (cached until the manifest / lock changes).
COPY apps/web/package.json apps/web/pnpm-lock.yaml apps/web/pnpm-workspace.yaml apps/web/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --dir apps/web install --frozen-lockfile --store-dir /pnpm/store

COPY apps/web apps/web
# The only lockfile is apps/web's, so Next traces from apps/web: server.js lands at .next/standalone/server.js.
# public/ is optional — create it so the COPY below works without one.
RUN pnpm --dir apps/web build && mkdir -p apps/web/public

FROM node:24-slim
RUN useradd --uid 10001 app
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./.next/static
COPY --from=build /repo/apps/web/public ./public
# Code stays root-owned; only Next's runtime cache is writable.
RUN mkdir -p .next/cache && chown app .next/cache
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=8080
USER app
EXPOSE 8080
# PORT: platforms (Cloud Run, Render, …) inject it; default 8080.
CMD ["node", "server.js"]
