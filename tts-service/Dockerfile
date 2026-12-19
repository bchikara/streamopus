# syntax=docker/dockerfile:1.7
#
# Cue voice service (Coqui TTS, TTS_PROVIDER=local-dev). DEVELOPMENT AND STAGING ONLY: the XTTS
# model licence (CPML) forbids commercial use, so the backend refuses it with NODE_ENV=production
# (services/aiProviders/config.ts). Production uses ElevenLabs, Azure or Google voices (no container).
# CPU only on purpose: it never serves production traffic.
#
#   docker build -t cue-tts tts-service
#   docker run -p 127.0.0.1:5001:5001 -e AI_SERVICE_SECRET=... -v tts-models:/models cue-tts   (secret required with NODE_ENV=production)

FROM python:3.10-slim-bookworm AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential \
 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN python -m venv /opt/venv \
 && /opt/venv/bin/pip install --no-cache-dir torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple \
 && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt

FROM python:3.10-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH=/opt/venv/bin:$PATH \
    TTS_HOME=/models \
    XDG_DATA_HOME=/models \
    NUMBA_CACHE_DIR=/tmp/numba-cache

RUN apt-get update \
 && apt-get install -y --no-install-recommends libsndfile1 ffmpeg tini espeak-ng \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/venv /opt/venv

WORKDIR /app
COPY app.py service_guard.py ./
RUN useradd --system --uid 10001 --home /app cue \
 && mkdir -p /models /tmp/tts-outputs \
 && chown -R cue /models /tmp/tts-outputs
USER cue

EXPOSE 5001
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD python -c "import urllib.request,sys; urllib.request.urlopen('http://127.0.0.1:5001/health', timeout=4); sys.exit(0)"

# One worker: each model is loaded once per process and kept in memory.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["gunicorn", "--bind", "0.0.0.0:5001", "--workers", "1", "--threads", "2", "--timeout", "300", "app:app"]
