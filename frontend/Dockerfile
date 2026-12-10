# syntax=docker/dockerfile:1.7
#
# Cue web app as a Node container (the alternative to Vercel, docs/DEPLOY.md "Frontend").
# Build from the repository root; NEXT_PUBLIC_* values are baked into the bundle at build time,
# so each environment (staging, production) gets its own image:
#
#   docker build -f frontend/Dockerfile \
#     --build-arg NEXT_PUBLIC_API_URL=https://api.example.com \
#     --build-arg NEXT_PUBLIC_GOOGLE_CLIENT_ID=... \
#     -t cue-web .
#   docker run -p 3000:3000 cue-web
#
# Next.js standalone output (NEXT_OUTPUT=standalone in next.config.js), plain HTTP on :3000 behind
# the load balancer's TLS. Runs as the unprivileged `node` user.

ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace frontend --include-workspace-root=false --no-audit --no-fund

FROM deps AS build
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID=""
ARG NEXT_PUBLIC_SENTRY_DSN=""
ARG NEXT_PUBLIC_STATUS_PAGE_URL=""
ARG NEXT_PUBLIC_PACK_CONTENT_ORIGIN=""
ARG NEXT_PUBLIC_APP_URL=""
# next build of this app wants about 6 GB of heap; lower it only on a smaller builder.
ARG BUILD_HEAP_MB=6144
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} \
    NEXT_PUBLIC_GOOGLE_CLIENT_ID=${NEXT_PUBLIC_GOOGLE_CLIENT_ID} \
    NEXT_PUBLIC_SENTRY_DSN=${NEXT_PUBLIC_SENTRY_DSN} \
    NEXT_PUBLIC_STATUS_PAGE_URL=${NEXT_PUBLIC_STATUS_PAGE_URL} \
    NEXT_PUBLIC_PACK_CONTENT_ORIGIN=${NEXT_PUBLIC_PACK_CONTENT_ORIGIN} \
    NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL} \
    NEXT_OUTPUT=standalone \
    NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=${BUILD_HEAP_MB}
COPY frontend frontend
RUN test -n "$NEXT_PUBLIC_API_URL" || (echo "NEXT_PUBLIC_API_URL build arg is required" && exit 1)
RUN cd frontend && npm run build

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Standalone output keeps the workspace layout: /app/node_modules (hoisted) and /app/frontend/server.js.
COPY --from=build --chown=node:node /app/frontend/.next/standalone ./
COPY --from=build --chown=node:node /app/frontend/.next/static ./frontend/.next/static
COPY --from=build --chown=node:node /app/frontend/public ./frontend/public
WORKDIR /app/frontend
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/status').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
