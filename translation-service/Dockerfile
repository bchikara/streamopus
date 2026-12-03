# syntax=docker/dockerfile:1.7
#
# Cue translation service (TRANSLATE_PROVIDER=local-dev). DEVELOPMENT AND STAGING ONLY: it calls an
# unofficial Google Translate endpoint, so the backend refuses it with NODE_ENV=production
# (services/aiProviders/config.ts). Production uses DeepL or Google Cloud Translation (no container).
#
#   docker build -t cue-translate translation-service
#   docker run -p 127.0.0.1:5003:5003 -e AI_SERVICE_SECRET=... cue-translate   (secret required with NODE_ENV=production)

FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=5003

RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt gunicorn==23.0.0
COPY app.py service_guard.py ./

RUN useradd --system --uid 10001 --home /app cue
USER cue

EXPOSE 5003
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import os,urllib.request,sys; urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT','5003'), timeout=4); sys.exit(0)"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "-c", "exec gunicorn --bind 0.0.0.0:${PORT} --workers 2 --threads 4 --timeout 120 app:app"]
