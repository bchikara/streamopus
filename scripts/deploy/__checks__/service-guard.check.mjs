// The local Python services refuse unauthenticated work and foreign file paths (security review 2026-12-02).
//
//   run (from scripts/):  node deploy/__checks__/service-guard.check.mjs
//
// The three copies of service_guard.py are identical; every service registers it on its work routes;
// the backend sends the secret; then transcription-service/checks/guard_check.py (secret compare,
// production refusal, realpath folder guard incl. symlinks and ../) runs with python3.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let n = 0;
let fail = 0;
const t = (name, ok, extra) => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const SERVICES = { 'transcription-service': ['/transcribe'], 'translation-service': ['/translate'], 'tts-service': ['/generate', '/clone', '/preview'] };
const guard = read('transcription-service/service_guard.py');
for (const [dir, routes] of Object.entries(SERVICES)) {
  t(`${dir}: service_guard.py is the same file`, read(`${dir}/service_guard.py`) === guard);
  const app = read(`${dir}/app.py`);
  const m = /protect\(app, \[([^\]]*)\]\)/.exec(app);
  const guarded = m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : [];
  t(`${dir}: work routes need the secret`, routes.every((r) => guarded.includes(r)), guarded);
  t(`${dir}: local run binds to this machine by default`, /app\.run\(host=os\.environ\.get\('HOST', '127\.0\.0\.1'\)/.test(app));
  t(`${dir}: the image ships the guard`, /COPY [^\n]*service_guard\.py/.test(read(`${dir}/Dockerfile`)));
}
const transcribe = read('transcription-service/app.py');
t('transcription: audio_path goes through the folder guard', /safe_path\(data\['audio_path'\], AUDIO_DIRS\)/.test(transcribe));
t('transcription image defaults to production and /work/tmp', /NODE_ENV=production/.test(read('transcription-service/Dockerfile')) && /ALLOWED_AUDIO_DIRS=\/work\/tmp/.test(read('transcription-service/Dockerfile')));

const registry = read('backend/src/services/aiProviders/registry.ts');
t('backend sends the secret to all three local services', (registry.match(/s\.AI_SERVICE_SECRET/g) ?? []).length === 3);
t('backend header name matches the services', /'x-cue-service-secret'/.test(read('backend/src/services/aiProviders/shared.ts')) && /HEADER = 'X-Cue-Service-Secret'/.test(guard));

const py = spawnSync('python3', [path.join(root, 'transcription-service/checks/guard_check.py')], { encoding: 'utf8' });
const tail = `${py.stdout ?? ''}${py.stderr ?? ''}`.trim().split('\n').slice(-1)[0];
t(`python guard checks (${tail})`, py.status === 0, `${py.stdout}${py.stderr}`.slice(-600));

process.stdout.write(`\n${n - fail} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
