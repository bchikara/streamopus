// Run: node lib/studio/__checks__/no-stream-keys.check.mjs
// Security review 2026-12-01: the live client names stream destinations by reference
// (lib/studio/liveTargets.ts) and never reads a stream key or an address with a key.
// Every file under the studio, its hooks and the go-live sheet that talks to the
// go-live or egress routes is read, and none may hold a key field, build a push
// address, or send raw addresses to egress update. The one form that takes a typed
// key (components/studio/modals/AddDestination.tsx) may only send it, once, to
// POST /api/livekit/destinations and reads back only the handle, host and hint.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra && !ok ? '  ' + extra : '')); };

const DIRS = ['components/studio', 'lib/studio', 'hooks', 'components/tape/golive'];
const LIVE_ROUTE = /\/api\/livekit\/egress|\/api\/livekit\/destinations|\/api\/social\/live\/|\/api\/setups\/[^'"`]*\/use|\/api\/sessions\/[^'"`]*\/host-setups/;
const KEY_FIELD = /\b(streamKey|stream_key|keyCipher|addUrls|removeUrls|addOutputUrls|removeOutputUrls|fullUrl)\b/;
const ADD_FORM = 'components/studio/modals/AddDestination.tsx';

function files(dir, out = []) {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '__checks__') files(rel, out); continue; }
    if (/\.(ts|tsx|mjs|js)$/.test(e.name)) out.push(rel);
  }
  return out;
}

const all = DIRS.flatMap((d) => files(d));
const live = all.filter((f) => LIVE_ROUTE.test(fs.readFileSync(path.join(root, f), 'utf8')));
const expected = ['components/studio/modals/LiveStreamPanel.tsx', 'components/studio/modals/SetupPicker.tsx', 'components/studio/modals/signedInLive.tsx', 'components/studio/producer/ProducerLivePanel.tsx', ADD_FORM];
t('the live client files are all found', expected.every((f) => live.includes(f)), expected.filter((f) => !live.includes(f)).join(', '));

for (const f of new Set([...live.filter((x) => x !== ADD_FORM), 'lib/studio/liveTargets.ts', 'lib/studio/liveState.ts'])) {
  const lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n');
  const bad = lines.map((l, i) => [i + 1, l]).filter(([, l]) => KEY_FIELD.test(l));
  t(`${f}: no key field`, bad.length === 0, bad.map(([i, l]) => `${i}: ${l.trim()}`).join(' | '));
  // A push address is only ever a platform preset (liveStreamPlatforms.tsx), never one read from the server or built with a key.
  const urls = lines.map((l, i) => [i + 1, l]).filter(([, l]) => /\brtmpUrl\b|\.url\b|\/\$\{[^}]*[Kk]ey/.test(l) && !/PLATFORMS|playerUrl|watchUrl/.test(l));
  t(`${f}: no push address held`, urls.length === 0, urls.map(([i, l]) => `${i}: ${l.trim()}`).join(' | '));
}

const form = fs.readFileSync(path.join(root, ADD_FORM), 'utf8');
const keyLines = form.split('\n').filter((l) => /\bstreamKey\b/.test(l));
t('typed key: sent once, as the body of POST /api/livekit/destinations', keyLines.length === 1 && /api\.post\('\/api\/livekit\/destinations'/.test(form) && /url: d\.server[^\n]*streamKey: d\.key/.test(form), keyLines.join(' | '));
const reg = fs.readFileSync(path.join(root, 'lib/studio/liveTargets.ts'), 'utf8').match(/interface RegisteredDestination \{([^}]*)\}/);
const fields = reg ? reg[1].split(';').map((x) => x.trim().split(':')[0].trim()).filter(Boolean).sort() : [];
t('what the server answers for a typed key: handle, host, hint, platform only', JSON.stringify(fields) === JSON.stringify(['handle', 'host', 'keyHint', 'platform']), fields.join(','));
t('the form reads only those back', /const \{ handle, platform, host, keyHint \} = r\.destination;/.test(form));

console.log(`\n${n - fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
