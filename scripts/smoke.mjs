#!/usr/bin/env node
// Smoke test: checks a running Cue end to end through its public API, the way
// a person uses it, then deletes everything it made. Run it after every
// deploy (and locally before pushing big changes). One line per step; exit
// code 1 if any step fails. Steps that need something not set up (the
// transcription service, test streaming) say SKIP with the reason.
//
//   SMOKE_WEB=https://localhost:<web> SMOKE_API=https://localhost:<api> npm run smoke   a local stack
//   SMOKE_WEB=https://app.example SMOKE_API=https://api.example \
//   SMOKE_EMAIL=smoke@... SMOKE_PASSWORD=... npm run smoke
//
// Options: --no-ai (skip transcription), --no-stream (skip the test stream).
// Use a dedicated account in production: what it records counts toward that
// account's plan for a moment, and it signs in once per run (sign-in limits
// allow 10 per 15 minutes per account).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Never a default: it makes and deletes things, and https://localhost:3000 / :8000 are the shared dev servers.
if (!process.env.SMOKE_WEB || !process.env.SMOKE_API) {
  process.stderr.write('Set SMOKE_WEB and SMOKE_API for the stack to test. The smoke test never falls back to https://localhost:3000 / :8000.\n');
  process.exit(1);
}
const WEB = process.env.SMOKE_WEB.replace(/\/$/, '');
const API = process.env.SMOKE_API.replace(/\/$/, '');
const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(API);
const EMAIL = process.env.SMOKE_EMAIL ?? (local ? 'e2e-host@test.local' : '');
const PASSWORD = process.env.SMOKE_PASSWORD ?? (local ? 'TestPass123' : '');
const args = new Set(process.argv.slice(2));
const AI = !args.has('--no-ai');
const STREAM = !args.has('--no-stream');
const CLIP = path.join(root, 'e2e/fixtures/short-clip.mp4');

if (!EMAIL || !PASSWORD) {
  process.stderr.write('Set SMOKE_EMAIL and SMOKE_PASSWORD (a dedicated account) to run against a non-local server.\n');
  process.exit(2);
}
// Local dev serves HTTPS with its own certificate.
if (local) { process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning'); }

const results = [];
const made = { projectId: null, sessionId: null, testStream: false };
let token = '';
let refreshCookie = '';

function log(status, name, ms, detail = '') {
  results.push(status);
  const pad = (s, n) => (s + ' '.repeat(n)).slice(0, n);
  process.stdout.write(`${pad(status, 5)} ${pad(name, 28)} ${pad(`${ms} ms`, 9)} ${detail}\n`);
}

async function step(name, fn) {
  const t0 = Date.now();
  try {
    const out = await fn();
    if (out && out.skip) log('SKIP', name, Date.now() - t0, out.skip);
    else log('PASS', name, Date.now() - t0, out?.detail ?? '');
    return true;
  } catch (e) {
    log('FAIL', name, Date.now() - t0, e.message);
    return false;
  }
}

/** JSON call to the API as the signed-in smoke account; throws with the server's message on failure. */
async function api(p, { method = 'GET', body, headers = {}, ok = [200, 201] } = {}) {
  const res = await fetch(`${API}${p}`, {
    method,
    headers: { Origin: WEB, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!ok.includes(res.status)) throw new Error(`${method} ${p} -> ${res.status} ${json.message || json.error || ''}`.trim());
  return { res, json };
}

const cookieFrom = (res, name) => res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`)) ?? '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  process.stdout.write(`Cue smoke test: web ${WEB}, api ${API}, account ${EMAIL.replace(/^(.).*@/, '$1***@')}\n\n`);

  let health = null;
  const up = await step('API health', async () => {
    const res = await fetch(`${API}/health`);
    health = await res.json().catch(() => null);
    if (!health) throw new Error(`/health -> ${res.status}`);
    const core = health.core ?? {};
    const bad = Object.entries(core).filter(([, v]) => v !== 'ok').map(([k, v]) => `${k} ${v}`);
    if (bad.length) throw new Error(`core not ok: ${bad.join(', ')}`);
    const down = Object.entries(health.services ?? {}).filter(([, v]) => v !== 'ok').map(([k]) => k);
    return { detail: `mongodb, redis, storage ok${down.length ? `; down: ${down.join(', ')}` : ''}` };
  });
  if (!up) return;

  await step('Web pages load', async () => {
    for (const p of ['/', '/signin', '/pricing']) {
      const res = await fetch(`${WEB}${p}`, { redirect: 'manual' });
      if (res.status >= 400) throw new Error(`${p} -> ${res.status}`);
    }
    return { detail: '/, /signin, /pricing' };
  });

  const signedIn = await step('Sign in', async () => {
    const { res, json } = await api('/api/auth/signin', { method: 'POST', body: { email: EMAIL, password: PASSWORD } });
    token = json.data?.accessToken ?? '';
    refreshCookie = cookieFrom(res, 'refreshToken');
    if (!token) throw new Error('no access token in the answer');
    await api('/api/auth/me');
    return { detail: refreshCookie ? 'token and refresh cookie issued' : 'token issued (no refresh cookie)' };
  });
  if (!signedIn) return;

  await step('Sign-in renewal', async () => {
    if (!refreshCookie) throw new Error('no refresh cookie from sign-in');
    const before = token;
    const { res, json } = await api('/api/auth/refresh', { method: 'POST', headers: { Cookie: refreshCookie } });
    token = json.data?.accessToken ?? '';
    const next = cookieFrom(res, 'refreshToken');
    if (!token || !next || next === refreshCookie) throw new Error('refresh did not rotate');
    refreshCookie = next;
    await api('/api/auth/me');
    return { detail: before === token ? 'rotated (same-second token)' : 'new token and refresh cookie' };
  });

  const showMade = await step('Create a show', async () => {
    const { json } = await api('/api/projects', { method: 'POST', body: { name: `Smoke test ${new Date().toISOString()}` } });
    made.projectId = json.show?.id;
    if (!made.projectId) throw new Error('no show id');
    return { detail: made.projectId };
  });

  let recordingId = null;
  if (showMade) {
    await step('Upload a clip to storage', async () => {
      const bytes = fs.readFileSync(CLIP);
      const { json: init } = await api('/api/uploads/multipart', {
        method: 'POST',
        body: { projectId: made.projectId, fileName: 'smoke-clip.mp4', fileSize: bytes.length, fileType: 'video', mimeType: 'video/mp4', totalParts: 1 },
      });
      const { json: part } = await api(`/api/uploads/multipart/${encodeURIComponent(init.uploadId)}/part-url`, { method: 'POST', body: { partNumber: 1 } });
      const put = await fetch(part.url, { method: 'PUT', body: bytes });
      if (!put.ok) throw new Error(`storage refused the part: ${put.status}`);
      const ETag = put.headers.get('etag');
      if (!ETag) throw new Error('storage gave no ETag (bucket CORS must expose ETag for browsers too)');
      await api(`/api/uploads/multipart/${encodeURIComponent(init.uploadId)}/parts`, { method: 'POST', body: { partNumber: 1, ETag, size: bytes.length } });
      const { json: done } = await api(`/api/uploads/multipart/${encodeURIComponent(init.uploadId)}/finalize`, { method: 'POST' });
      recordingId = done.recordingId;
      if (!recordingId) throw new Error('finalize made no recording');
      return { detail: `${Math.round(bytes.length / 1024)} KB -> recording ${recordingId}` };
    });
  }

  if (recordingId) {
    await step('Transcript', async () => {
      if (!AI) return { skip: '--no-ai' };
      if (health?.services?.transcription !== 'ok') return { skip: 'transcription service is not up' };
      // The upload's processing (audio extraction) runs first; transcription can start once it has.
      const deadline = Date.now() + 240_000;
      let started = false;
      while (!started) {
        const { res, json } = await api(`/api/recordings/${recordingId}/transcript`, { method: 'POST', ok: [200, 201, 202, 400, 409] });
        if (res.status < 300 || res.status === 409) started = true;
        else if (Date.now() > deadline) throw new Error(`could not start: ${json.message ?? res.status}`);
        else await sleep(5000);
      }
      while (Date.now() < deadline) {
        const { json } = await api(`/api/recordings/${recordingId}/transcript`);
        if (json.status === 'ready') return { detail: `${json.transcript?.words?.length ?? 0} words, ${json.transcript?.language ?? '?'}` };
        if (json.status === 'failed') throw new Error('transcription failed');
        await sleep(4000);
      }
      throw new Error('not ready after 4 minutes');
    });
  }

  const sessionMade = await step('Create a session', async () => {
    const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const { json } = await api('/api/sessions', { method: 'POST', body: { name: 'Smoke test session', date: day, startTime: '10:00', endTime: '10:30', timezone: 'UTC' } });
    made.sessionId = json.session?._id ?? json.session?.id;
    if (!made.sessionId) throw new Error('no session id');
    return { detail: made.sessionId };
  });

  if (sessionMade) {
    await step('Video room join token', async () => {
      const { json } = await api('/api/livekit/token', { method: 'POST', body: { roomName: made.sessionId, name: 'Smoke test' } });
      if (!json.token || !json.wsUrl) throw new Error('no token or room address');
      return { detail: json.wsUrl };
    });

    await step('Private test stream', async () => {
      if (!STREAM) return { skip: '--no-stream' };
      const { json: avail } = await api('/api/livekit/egress/test');
      if (!avail.available) return { skip: 'test streaming is not configured on this server' };
      const { res, json } = await api('/api/livekit/egress/test', { method: 'POST', body: { roomName: made.sessionId }, ok: [200, 409] });
      // LiveKit streams only a room someone is in; joining with a camera needs a browser (the e2e tests do that).
      if (res.status === 409) return { skip: 'the room is empty (streaming a live room is covered by the browser tests)' };
      made.testStream = true;
      if (!json.playerUrl) throw new Error('no player address');
      await api('/api/livekit/egress/test/stop', { method: 'POST', body: { roomName: made.sessionId } });
      made.testStream = false;
      return { detail: 'started and stopped' };
    });
  }
}

async function cleanup() {
  const t0 = Date.now();
  const left = [];
  if (made.testStream) await api('/api/livekit/egress/test/stop', { method: 'POST', body: { roomName: made.sessionId } }).catch(() => left.push('test stream'));
  if (made.sessionId) await api(`/api/sessions/${made.sessionId}`, { method: 'DELETE' }).catch(() => left.push(`session ${made.sessionId}`));
  if (made.projectId) await api(`/api/projects/${made.projectId}`, { method: 'DELETE' }).catch(() => left.push(`show ${made.projectId}`));
  if (refreshCookie) await api('/api/auth/logout', { method: 'POST', headers: { Cookie: refreshCookie } }).catch(() => undefined);
  if (made.sessionId || made.projectId) {
    if (left.length) log('FAIL', 'Clean up', Date.now() - t0, `left behind: ${left.join(', ')}`);
    else log('PASS', 'Clean up', Date.now() - t0, 'show, recording, files and session deleted');
  }
}

try {
  await run();
} catch (e) {
  log('FAIL', 'Smoke test', 0, e.message);
} finally {
  await cleanup();
  const failed = results.filter((r) => r === 'FAIL').length;
  const skipped = results.filter((r) => r === 'SKIP').length;
  process.stdout.write(`\n${failed ? 'FAILED' : 'ALL PASS'}: ${results.length - failed - skipped} passed, ${failed} failed, ${skipped} skipped\n`);
  process.exit(failed ? 1 : 0);
}
