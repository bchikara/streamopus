# syntax=docker/dockerfile:1.7
#
# Cue backend: one image for the API (dist/server.js) and the worker (dist/worker.js).
# Build from the repository root (the workspace lock file is the source of truth):
#
#   docker build -f backend/Dockerfile -t cue-backend .
#   docker run -e PROCESS_ROLE=api    ... cue-backend                       # API + Socket.io on :8000
#   docker run -e PROCESS_ROLE=worker ... cue-backend node dist/worker.js   # jobs + timed loops, health on :8001
#
# Inside: Node 24, ffmpeg 5 with libass + ffprobe, poppler-utils (slide decks), Python 3 with
# OpenCV (auto-frame, Keep in frame), Playwright's chromium-headless-shell (export layers, person
# segmentation), mongodump/mongorestore (database backups), tini (signals reach Node, ffmpeg
# children are reaped). Runs as the unprivileged `node` user. docs/DEPLOY.md has the rest.

ARG NODE_IMAGE=node:24-bookworm-slim
ARG PLAYWRIGHT_VERSION=1.56.1

# ---- dependencies (all, for the TypeScript build) ----
FROM ${NODE_IMAGE} AS build-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/package.json
COPY backend/package.json backend/package.json
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace backend --include-workspace-root=false --no-audit --no-fund

# ---- compile ----
FROM build-deps AS build
COPY backend/tsconfig.json backend/tsconfig.build.json backend/
COPY backend/src backend/src
RUN cd backend && node /app/node_modules/typescript/bin/tsc -p tsconfig.build.json

# ---- production dependencies only ----
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/package.json
COPY backend/package.json backend/package.json
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace backend --include-workspace-root=false --omit=dev --no-audit --no-fund \
 && mkdir -p backend/node_modules

# mongodump / mongorestore for the daily backup (BACKUP_ENABLED on one worker).
FROM mongo:7 AS mongo-tools

# ---- runtime ----
FROM ${NODE_IMAGE} AS runtime
ARG PLAYWRIGHT_VERSION
ENV NODE_ENV=production \
    PORT=8000 \
    WORKER_HEALTH_PORT=8001 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    SUBJECT_PYTHON=/opt/cv/bin/python \
    NODE_OPTIONS=--enable-source-maps

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      tini ca-certificates ffmpeg poppler-utils python3 python3-venv \
      fonts-inter fonts-dejavu-core libgssapi-krb5-2 \
 && python3 -m venv /opt/cv \
 && /opt/cv/bin/pip install --no-cache-dir opencv-python-headless==4.10.0.84 numpy==1.26.4 \
 && npx -y playwright-core@${PLAYWRIGHT_VERSION} install --with-deps chromium-headless-shell \
 && chmod -R a+rX /ms-playwright \
 && rm -rf /var/lib/apt/lists/* /root/.npm /tmp/*

COPY --from=mongo-tools /usr/bin/mongodump /usr/bin/mongorestore /usr/bin/

WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/backend/node_modules ./backend/node_modules
COPY --chown=node:node backend/package.json backend/package.json
COPY --chown=node:node backend/assets backend/assets
# The show pack runtime (served by dist/packOrigin.js on PACK_CONTENT_ORIGIN, docs/THEME_PACKS.md 6).
COPY --chown=node:node backend/pack-runtime backend/pack-runtime
COPY --from=build --chown=node:node /app/backend/dist backend/dist

# Shared temp folder: with TRANSCRIBE_PROVIDER=local the transcription service reads files from here (same volume).
RUN mkdir -p /work/tmp backend/.outbox && chown -R node:node /work backend/.outbox
ENV TMPDIR=/work/tmp

WORKDIR /app/backend
USER node
EXPOSE 8000 8001

# The API answers on PORT, a worker on WORKER_HEALTH_PORT; liveness only (no outside calls).
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "const w=process.env.PROCESS_ROLE==='worker';const p=w?process.env.WORKER_HEALTH_PORT:process.env.PORT;fetch('http://127.0.0.1:'+p+'/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.js"]
