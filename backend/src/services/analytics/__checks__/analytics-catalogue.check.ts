/**
 * Product analytics (docs/ANALYTICS.md): the catalogue, the event check, the
 * request body sent to PostHog, and every track() call in the code.
 *
 *   - no catalogue property key looks like personal data (PII_KEY), and no
 *     property can hold free text (number, boolean or a fixed list only);
 *   - checkEvent refuses unknown events, wrong types, extra or missing
 *     properties, and server events posted by the browser;
 *   - the capture body carries the account id only as distinct_id, no address;
 *   - every track('<event>', { ... }) call in backend/src and frontend uses a
 *     catalogue event from the right side, with exactly its property keys,
 *     and literal values of the right type;
 *   - the browser's list (frontend/lib/analytics/events.ts) equals the
 *     catalogue's client events.
 * Pure: reads files only.
 *
 *   run: npx tsx src/services/analytics/__checks__/analytics-catalogue.check.ts
 */
import fs from 'fs';
import path from 'path';
import { EVENTS, PII_KEY, checkEvent, uuidFromHash, type EventSpec, type PropSpec } from '../../../utils/analytics/catalogue';
import { captureBody } from '../../../utils/analytics/capture';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const catalogue = EVENTS as unknown as Record<string, EventSpec>;
const names = Object.keys(catalogue);

// The catalogue.
check(names.length >= 10, 'catalogue lists the funnel', names.length);
for (const [name, spec] of Object.entries(catalogue)) {
  check(/^[a-z]+(_[a-z]+)*$/.test(name), `${name}: snake_case name`);
  check(spec.about.length > 10, `${name}: has a description`);
  for (const [key, p] of Object.entries(spec.props)) {
    check(/^[a-z]+(_[a-z]+)*$/.test(key), `${name}.${key}: snake_case key`);
    check(!PII_KEY.test(key), `${name}.${key}: key does not look like personal data`);
    check(p === 'number' || p === 'boolean' || (Array.isArray(p) && p.length > 0 && p.every((w) => /^[a-z0-9_]+$/.test(w))), `${name}.${key}: number, boolean or a list of fixed words`);
  }
}
for (const bad of ['email', 'user_email', 'name', 'display_name', 'ip', 'client_ip', 'transcript', 'title', 'url', 'phone', 'access_token']) check(PII_KEY.test(bad), `PII_KEY catches ${bad}`);
for (const ok of ['minutes', 'audio_only', 'platform', 'role', 'people', 'formats', 'method']) check(!PII_KEY.test(ok), `PII_KEY lets ${ok} through`);

// checkEvent.
check(checkEvent('studio_created', {}, 'server').ok, 'empty props accepted');
check(checkEvent('studio_created', undefined, 'server').ok, 'missing props read as empty');
check(checkEvent('recording_started', { audio_only: true, rehearsal: false }, 'server').ok, 'typed props accepted');
check(!checkEvent('recording_started', { audio_only: 'yes', rehearsal: false }, 'server').ok, 'wrong boolean refused');
check(!checkEvent('recording_started', { audio_only: true }, 'server').ok, 'missing prop refused');
check(!checkEvent('studio_created', { email: 'a@b.c' }, 'server').ok, 'extra prop refused');
check(!checkEvent('recording_finished', { minutes: Number.NaN }, 'server').ok, 'NaN refused');
check(!checkEvent('plan_changed', { from: 'free', to: 'gold', upgrade: true }, 'server').ok, 'word outside the list refused');
check(!checkEvent('made_up', {}, 'server').ok, 'unknown event refused');
check(!checkEvent('__proto__', {}, 'server').ok, 'prototype keys are not events');
check(!checkEvent('plan_changed', { from: 'free', to: 'pro', upgrade: true }, 'client').ok, 'browser cannot send a server event');
check(checkEvent('invite_link_copied', { role: 'guest' }, 'client').ok, 'browser can send a client event');
check(!checkEvent('app_opened', [], 'client').ok, 'array props refused');

// Capture body.
const at = new Date('2026-11-30T10:00:00Z');
const body = captureBody({ event: 'studio_created', distinctId: '64b7f0c2a1b2c3d4e5f60718', props: {}, at, dedupeKey: 'x' }, 'phc_test');
const props = body.properties as Record<string, unknown>;
check(body.distinct_id === '64b7f0c2a1b2c3d4e5f60718' && body.timestamp === at.toISOString(), 'account id as distinct_id, timestamp set');
check(props.$ip === null && props.$geoip_disable === true && props.$process_person_profile === false, 'no address, no place, no person profile');
check(typeof body.uuid === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(body.uuid), 'dedupe key gives a UUID', body.uuid);
const again = captureBody({ event: 'studio_created', distinctId: 'a', props: {}, at: new Date(), dedupeKey: 'x' }, 'k');
check(again.uuid === body.uuid, 'same key, same uuid');
check(!('uuid' in captureBody({ event: 'studio_created', distinctId: 'a', props: {}, at }, 'k')), 'no key, no uuid');
check(uuidFromHash('f'.repeat(64)).length === 36, 'uuid length');

// The browser's list equals the catalogue's client events (read as text: the frontend is outside this package).
const root = path.resolve(__dirname, '../../../../..');
const feText = fs.readFileSync(path.join(root, 'frontend/lib/analytics/events.ts'), 'utf8');
const literal = /CLIENT_EVENTS = (\{[\s\S]*?\n\}) as const;/.exec(feText)?.[1] ?? '';
let CLIENT_EVENTS: unknown = null;
try {
  CLIENT_EVENTS = JSON.parse(literal.replace(/'/g, '"').replace(/([a-z_]+):/g, '"$1":').replace(/,(\s*[}\]])/g, '$1'));
} catch (e) {
  check(false, 'frontend/lib/analytics/events.ts CLIENT_EVENTS is a plain literal', String(e));
}
const serverClient = Object.fromEntries(Object.entries(catalogue).filter(([, s]) => s.from === 'client').map(([n, s]) => [n, s.props]));
check(JSON.stringify(CLIENT_EVENTS) === JSON.stringify(serverClient), 'frontend/lib/analytics/events.ts matches the catalogue', { frontend: CLIENT_EVENTS, server: serverClient });

// Every track() call in the code (files that import the analytics track helper).
const SKIP = new Set(['node_modules', '.next', '__checks__', 'dist', 'build', 'public', 'e2e']);
function files(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) files(path.join(dir, e.name), out); continue; }
    if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(path.join(dir, e.name));
  }
  return out;
}

function literalOk(spec: PropSpec, raw: string): boolean | null {
  const v = raw.trim();
  if (v === 'true' || v === 'false') return spec === 'boolean';
  if (/^-?\d+(\.\d+)?$/.test(v)) return spec === 'number';
  const word = /^'([^']*)'$/.exec(v);
  if (word) return Array.isArray(spec) && spec.includes(word[1]);
  return null;
}

function checkCall(file: string, side: 'server' | 'client', event: string, propsText: string): void {
  const where = `${path.relative(root, file)} ${event}`;
  const spec = catalogue[event];
  if (!spec) { check(false, `${where}: event is in the catalogue`); return; }
  check(spec.from === side, `${where}: sent from the ${spec.from}`);
  const parts = propsText.split(',').map((p) => p.trim()).filter(Boolean);
  const keys = parts.map((p) => p.split(':')[0].trim());
  check(JSON.stringify([...keys].sort()) === JSON.stringify(Object.keys(spec.props).sort()), `${where}: property keys match`, keys);
  for (const p of parts) {
    const [k, ...rest] = p.split(':');
    const s = spec.props[k.trim()];
    if (!s || !rest.length) continue;
    const ok = literalOk(s, rest.join(':'));
    if (ok !== null) check(ok, `${where}: ${k.trim()} literal has the right type`);
  }
}

const SERVER_CALL = /\btrack(?:ForShow)?\(\s*[^,()]+(?:\([^()]*\))?[^,()]*,\s*'([a-z_]+)'\s*,\s*\{([^{}]*)\}/g;
const CLIENT_CALL = /\btrack\(\s*'([a-z_]+)'\s*,\s*\{([^{}]*)\}/g;
const seen = new Set<string>();
let calls = 0;
for (const [dir, side, re] of [['backend/src', 'server', SERVER_CALL], ['frontend', 'client', CLIENT_CALL]] as const) {
  for (const f of files(path.join(root, dir))) {
    const text = fs.readFileSync(f, 'utf8');
    if (!/analytics\/track['"]/.test(text)) continue;
    for (const m of text.matchAll(re)) { calls++; seen.add(m[1]); checkCall(f, side, m[1], m[2]); }
    const loose = (text.match(/\btrack(?:ForShow)?\(/g) ?? []).length;
    const matched = [...text.matchAll(re)].length;
    check(loose === matched, `${path.relative(root, f)}: every track() call is readable by this check`, { loose, matched });
  }
}
check(calls >= 12, 'found the instrumented calls', calls);
for (const n of names) if (n !== 'app_opened') check(seen.has(n), `${n} is sent somewhere`);

process.stdout.write(`\n${passed}/${passed + failed} passed\n`);
if (failed) process.exit(1);
