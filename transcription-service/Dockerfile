# syntax=docker/dockerfile:1.7
#
# Cue transcription service (faster-whisper), CPU build. GPU build: Dockerfile.gpu.
#
#   docker build -t cue-transcribe transcription-service
#   docker run -p 127.0.0.1:5002:5002 -e AI_SERVICE_SECRET=... -v cue-tmp:/work/tmp -v whisper-models:/models cue-transcribe
#
# Only used with TRANSCRIBE_PROVIDER=local. The backend sends a FILE PATH, not the audio, so this
# container must see the backend's temp folder at the same path: mount the volume the API and
# worker use as TMPDIR (/work/tmp) here too (docs/DEPLOY.md "Python services"). Calls need the
# backend's AI_SERVICE_SECRET (required: the image runs with NODE_ENV=production) and may only name
# files under ALLOWED_AUDIO_DIRS (/work/tmp). Never publish the port beyond the private network.
# Models download on first use into /models (a volume keeps them across restarts); set
# --build-arg PRELOAD_MODEL=small to bake one into the image instead.

FROM python:3.11-slim-bookworm

ARG PRELOAD_MODEL=""
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=5002 \
    NODE_ENV=production \
    ALLOWED_AUDIO_DIRS=/work/tmp \
    HF_HOME=/models \
    WHISPER_MODEL=small \
    WHISPER_DEVICE=cpu

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg tini \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt gunicorn==23.0.0

COPY app.py engines.py service_guard.py ./

RUN useradd --system --uid 1000 --home /app cue \
 && mkdir -p /models /work/tmp \
 && chown -R cue /models /work
USER cue

RUN if [ -n "$PRELOAD_MODEL" ]; then python -c "from faster_whisper import WhisperModel; WhisperModel('$PRELOAD_MODEL', device='cpu', compute_type='int8')"; fi

EXPOSE 5002
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD python -c "import os,urllib.request,sys; urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT','5002'), timeout=4); sys.exit(0)"

# One process holds the model; threads take the HTTP calls, WHISPER_NUM_WORKERS sets parallel transcriptions.
# No request timeout: a long take is one call (the backend sets its own).
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "-c", "exec gunicorn --bind 0.0.0.0:${PORT} --workers 1 --threads 4 --timeout 0 app:app"]
