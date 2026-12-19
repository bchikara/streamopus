"""Shared secret and file-path guard for Cue's local Python services.

The same file sits in transcription-service, translation-service and
tts-service (each is its own Docker build context);
scripts/deploy/__checks__/service-guard.check.mjs fails when the copies differ
and runs transcription-service/checks/guard_check.py.

Security review 2026-12-02:
- Calls that do work need the X-Cue-Service-Secret header (AI_SERVICE_SECRET,
  the backend sends the same value), compared in constant time. In production
  (NODE_ENV or FLASK_ENV = production) the service refuses to start without
  the secret; in local development an unset secret lets every call through.
- A file path from a request is resolved with realpath and must sit inside an
  allowed folder (ALLOWED_AUDIO_DIRS, os.pathsep-separated; production default
  /work/tmp, the volume shared with the API and worker; development default the
  temp folder), so a caller cannot make the service read any other file.
"""
import hmac
import os
import sys
import tempfile

HEADER = 'X-Cue-Service-Secret'


def is_production(environ=None):
    env = os.environ if environ is None else environ
    return 'production' in ((env.get('NODE_ENV') or '').strip().lower(), (env.get('FLASK_ENV') or '').strip().lower())


def service_secret(environ=None):
    """The shared secret; raises SystemExit in production when it is missing."""
    env = os.environ if environ is None else environ
    secret = (env.get('AI_SERVICE_SECRET') or '').strip()
    if not secret and is_production(env):
        print('AI_SERVICE_SECRET is required in production (the backend sends it as X-Cue-Service-Secret)', file=sys.stderr)
        # 3 = gunicorn's "worker failed to boot": the whole server stops instead of restarting the worker forever.
        raise SystemExit(3)
    return secret


def secret_ok(expected, given):
    """True when no secret is configured (development) or the header matches, in constant time."""
    if not expected:
        return True
    if not isinstance(given, str) or not given:
        return False
    return hmac.compare_digest(expected.encode('utf-8'), given.encode('utf-8'))


def allowed_dirs(environ=None):
    env = os.environ if environ is None else environ
    raw = (env.get('ALLOWED_AUDIO_DIRS') or '').strip()
    if raw:
        dirs = [d for d in raw.split(os.pathsep) if d.strip()]
    elif is_production(env):
        dirs = ['/work/tmp']
    else:
        dirs = [tempfile.gettempdir(), '/tmp']
    return [os.path.realpath(d) for d in dirs]


def safe_path(path, dirs):
    """The resolved path when it is a file path strictly inside one of `dirs`, else None."""
    if not isinstance(path, str) or not path or '\x00' in path:
        return None
    real = os.path.realpath(path)
    for d in dirs:
        try:
            if real != d and os.path.commonpath([real, d]) == d:
                return real
        except ValueError:
            continue
    return None


def protect(app, paths):
    """Answer 401 to calls to `paths` without the secret. Returns the secret (empty in development)."""
    from flask import jsonify, request

    expected = service_secret()

    @app.before_request
    def _require_secret():
        if any(request.path == p or request.path.startswith(p.rstrip('/') + '/') for p in paths):
            if not secret_ok(expected, request.headers.get(HEADER)):
                return jsonify({'success': False, 'error': 'unauthorized'}), 401
        return None

    return expected
