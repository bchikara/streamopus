/**
 * The public API's pure rules: key format and hashing, the Bearer header,
 * who may make which key, expiry, what a key may do on a request (scopes,
 * read-only, maker's current role), last-use throttling and the country-only
 * audit; cursor pagination; webhook signatures, retry waits, turning a
 * failing endpoint off, and endpoint address rules.
 *
 *   run: npx tsx src/utils/__checks__/api-key-rules.check.ts   (no database, no Redis, no network)
 */
// Nothing here connects, but never let a stray import reach the shared Redis.
process.env.REDIS_HOST = '127.0.0.1';
process.env.REDIS_PORT = '1';

import {
  countryOf, effectiveRole, hashKey, keyFromHeader, keyRoleCeiling, keyState, looksLikeKey, makeKey, readCreate, scopeVerdict, shouldTouch, KEY_PREFIX,
} from '../apiKeyRules';
import { afterCursor, decodeCursor, encodeCursor, pageOf, readLimit } from '../apiPagination';
import { sudoPass, sudoPassValid, sudoVerdict, SUDO_WINDOW_MS } from '../sudoRules';
import { holdsSecret, REDACTED, SECRET_SHOWN_ONCE_NOTE, storableAnswer } from '../idempotencyRedact';
import { MAX_ATTEMPTS, readEndpointUrl, readEvents, retryWaitMs, shouldDisable, signatureHeader, verifySignature, delivered, clipResponse } from '../webhookRules';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const NOW = Date.UTC(2026, 11, 1, 12);

function keys(): void {
  const m = makeKey();
  check(m.key.startsWith(KEY_PREFIX) && m.key.length === KEY_PREFIX.length + 43 && looksLikeKey(m.key), 'keys: cue_live_ + 43 base64url characters (256 bits)', m.key.length);
  check(m.hash === hashKey(m.key) && /^[0-9a-f]{64}$/.test(m.hash) && !m.hash.includes(m.key.slice(9)), 'keys: only a SHA-256 is stored', m.hash);
  check(m.prefix === m.key.slice(0, 13) && m.last4 === m.key.slice(-4), 'keys: prefix and last four shown afterwards');
  check(makeKey().key !== makeKey().key, 'keys: every key is new');
  check(keyFromHeader(`Bearer ${m.key}`) === m.key && keyFromHeader(`bearer  ${m.key}`) === m.key, 'header: Bearer key read');
  check(keyFromHeader('Bearer eyJhbGciOiJIUzI1NiJ9.e30.x') === null, 'header: an app sign-in token is not a key');
  check(keyFromHeader(m.key) === null && keyFromHeader(undefined) === null && keyFromHeader(`Bearer ${m.key}x`) === null, 'header: no Bearer, nothing, or a wrong length is refused');
}

function creating(): void {
  const all = ['shows:read', 'posts:write', 'webhooks:manage'];
  const ok = readCreate({ name: ' Zapier ', scopes: ['posts:read', 'shows:read'] }, 'editor', NOW);
  check(ok.ok && ok.value.name === 'Zapier' && ok.value.kind === 'personal' && ok.value.role === 'viewer' && ok.value.scopes.join() === 'shows:read,posts:read', 'create: read scopes make a read-only key, scopes in a fixed order', ok);
  check(ok.ok && ok.value.expiresAt?.getTime() === NOW + 90 * 86_400_000, 'create: 90 days by default (Vercel)');
  const never = readCreate({ name: 'n', scopes: ['shows:read'], expiresInDays: 'never' }, 'viewer', NOW);
  check(never.ok && never.value.expiresAt === null, 'create: never expires when asked');
  check(!readCreate({ name: 'n', scopes: ['shows:read'], expiresInDays: 12 }, 'owner', NOW).ok, 'create: only the listed expiry choices');
  check(!readCreate({ name: '', scopes: ['shows:read'] }, 'owner', NOW).ok && !readCreate({ name: 'x'.repeat(61), scopes: ['shows:read'] }, 'owner', NOW).ok, 'create: a name of 1-60 characters');
  check(!readCreate({ name: 'n', scopes: [] }, 'owner', NOW).ok && !readCreate({ name: 'n', scopes: ['shows:write'] }, 'owner', NOW).ok, 'create: at least one known scope');
  const viewerWrite = readCreate({ name: 'n', scopes: ['posts:write'] }, 'viewer', NOW);
  check(!viewerWrite.ok && viewerWrite.status === 403, 'create: a viewer cannot make a write key', viewerWrite);
  const editorHooks = readCreate({ name: 'n', scopes: ['webhooks:manage'] }, 'editor', NOW);
  check(!editorHooks.ok && editorHooks.status === 403, 'create: only owners and admins give a key webhooks:manage');
  const editorWs = readCreate({ name: 'n', kind: 'workspace', scopes: ['shows:read'] }, 'editor', NOW);
  check(!editorWs.ok && editorWs.status === 403, 'create: only owners and admins make workspace keys');
  const admin = readCreate({ name: 'n', kind: 'workspace', scopes: all }, 'admin', NOW);
  check(admin.ok && admin.value.role === 'editor' && admin.value.kind === 'workspace', 'create: an admin makes a workspace key with every scope');
  check(!readCreate({ name: 'n', scopes: ['shows:read'] }, null, NOW).ok, 'create: not a member, no key');
  check(keyRoleCeiling('viewer') === 'viewer' && keyRoleCeiling('editor') === 'editor' && keyRoleCeiling('owner') === 'editor', 'create: viewers read, everyone else read and write');
}

function using(): void {
  check(keyState({}, NOW) === 'active' && keyState({ revokedAt: new Date(NOW - 1) }, NOW) === 'revoked' && keyState({ expiresAt: new Date(NOW) }, NOW) === 'expired', 'state: active, revoked, expired (at the second)');
  check(effectiveRole('editor', 'editor') === 'editor' && effectiveRole('editor', 'viewer') === 'viewer' && effectiveRole('viewer', 'owner') === 'viewer', 'role: never more than the key or its maker now');
  check(effectiveRole('editor', null) === null, 'role: a maker who left makes the key dead');
  const missing = scopeVerdict(['shows:read'], 'editor', 'clips:read', 'owner');
  check(!missing.ok && missing.code === 'missing_scope', 'scope: a missing scope is refused');
  const ro = scopeVerdict(['posts:write'], 'viewer', 'posts:write', 'viewer');
  check(!ro.ok && ro.code === 'read_only_key', 'scope: a read-only key never writes, whatever it lists');
  const hooks = scopeVerdict(['webhooks:manage'], 'editor', 'webhooks:manage', 'editor');
  check(!hooks.ok && hooks.code === 'admin_required', 'scope: webhooks need a maker who is still owner or admin');
  check(scopeVerdict(['webhooks:manage'], 'editor', 'webhooks:manage', 'admin').ok && scopeVerdict(['posts:write'], 'editor', 'posts:write', 'editor').ok, 'scope: allowed when all hold');
  check(countryOf('de') === 'DE' && countryOf(['FR']) === 'FR' && countryOf('XX') === null && countryOf('1.2.3.4') === null && countryOf(undefined) === null, 'audit: two-letter country only, never an address');
  check(shouldTouch(null, null, 'DE', NOW) && !shouldTouch(new Date(NOW - 5000), 'DE', 'DE', NOW) && shouldTouch(new Date(NOW - 5000), 'DE', 'FR', NOW) && shouldTouch(new Date(NOW - 61_000), 'DE', null, NOW), 'audit: written at most once a minute, or when the country changes');
}

function paging(): void {
  const c = encodeCursor({ at: NOW, id: '64b7f0c2a1b2c3d4e5f60718' });
  const back = decodeCursor(c);
  check(back !== null && back !== 'bad' && back.at === NOW && back.id === '64b7f0c2a1b2c3d4e5f60718', 'cursor: round trip');
  check(decodeCursor('nope') === 'bad' && decodeCursor(Buffer.from('1.{"$ne":1}').toString('base64url')) === 'bad' && decodeCursor(undefined) === null, 'cursor: anything this API did not make is refused');
  check(readLimit(undefined) === 20 && readLimit('500') === 100 && readLimit('0') === 'bad' && readLimit('2.5') === 'bad', 'limit: default 20, at most 100, whole numbers');
  const f = afterCursor({ at: NOW, id: 'x' }, (s) => s) as { $or: Array<Record<string, unknown>> };
  check(Array.isArray(f.$or) && f.$or.length === 2, 'cursor: rows strictly after (createdAt, id)');
  const rows = [3, 2, 1].map((n) => ({ _id: `64b7f0c2a1b2c3d4e5f6071${n}`, createdAt: new Date(NOW - n) }));
  const p = pageOf(rows, 2, (r) => r._id);
  check(p.has_more && p.data.length === 2 && typeof p.next_cursor === 'string' && !pageOf(rows.slice(0, 2), 2, (r) => r._id).has_more, 'page: limit + 1 rows say there is more');
}

function webhooks(): void {
  const secret = 'whsec_test';
  const body = '{"id":"evt_1"}';
  const t = Math.floor(NOW / 1000);
  const h = signatureHeader(body, secret, t);
  check(/^t=\d+,v1=[0-9a-f]{64}$/.test(h), 'sign: t=<unix>,v1=<hmac>', h);
  check(verifySignature(body, h, secret, NOW).ok, 'sign: a receiver verifies it');
  const tampered = verifySignature(body.replace('1', '2'), h, secret, NOW);
  check(!tampered.ok && tampered.reason === 'mismatch', 'sign: a changed body fails');
  check(!verifySignature(body, h, 'whsec_other', NOW).ok, 'sign: another secret fails');
  const old = verifySignature(body, h, secret, NOW + 301_000);
  check(!old.ok && old.reason === 'too-old', 'sign: a replay after 5 minutes fails');
  check(retryWaitMs(1) === 60_000 && retryWaitMs(2) === 300_000 && retryWaitMs(7) === 86_400_000 && retryWaitMs(30) === 86_400_000 && retryWaitMs(1, 0.001) === 60, 'retry: 1 min, 5 min ... 24 h; scaled for checks');
  check(MAX_ATTEMPTS === 8, 'retry: 8 attempts in all');
  check(!shouldDisable(null, NOW) && !shouldDisable(new Date(NOW - 86_400_000), NOW) && shouldDisable(new Date(NOW - 3 * 86_400_000), NOW), 'disable: after 3 days of failures only');
  check(delivered(200) && delivered(204) && !delivered(301) && !delivered(500), 'deliver: 2xx only; redirects are failures');
  check(clipResponse('x'.repeat(600)).length === 501, 'log: answers cut to 500 characters');
  check(readEndpointUrl('https://hooks.example.com/cue', false).ok, 'url: https on 443 is fine');
  for (const bad of ['http://hooks.example.com/', 'https://u:p@hooks.example.com/', 'https://hooks.example.com:8443/', 'ftp://x/', 'not a url', 'file:///etc/passwd']) {
    check(!readEndpointUrl(bad, false).ok, `url: refused ${bad}`);
  }
  check(readEndpointUrl('http://127.0.0.1:9999/', true).ok, 'url: local test addresses only when allowed (never in production)');
  check(readEvents(['post.failed', 'recording.ready'])?.join() === 'recording.ready,post.failed' && readEvents(['nope']) === null && readEvents([]) === null, 'events: known ones, at least one');
}

function replays(): void {
  const secret = `whsec_${'a'.repeat(43)}`;
  const kept = JSON.parse(storableAnswer({ id: 'we_1', object: 'webhook_endpoint', secret, secret_shown: true }, ['secret'])) as Record<string, unknown>;
  check(kept.id === 'we_1' && kept.secret === null && kept.secret_shown === false && kept.secret_note === SECRET_SHOWN_ONCE_NOTE, 'replay: a declared secret field is replaced by null + secret_shown false + a note', kept);
  const stray = storableAnswer({ id: 'x', nested: { token: `cue_live_${'B'.repeat(43)}` }, list: [secret] });
  check(!holdsSecret(stray) && stray.split(REDACTED).length === 3, 'replay: an undeclared secret-looking string is masked anywhere in the body', stray);
  const plain = storableAnswer({ id: 'p_1', title: 'whsec is a word', n: 3 });
  check(plain === JSON.stringify({ id: 'p_1', title: 'whsec is a word', n: 3 }), 'replay: an answer without secrets is kept as it was');
  check(!('secret_shown' in (JSON.parse(storableAnswer({ id: 'y' }, ['secret'])) as object)), 'replay: no marker added when the field is absent (an error answer)');
}

function sudo(): void {
  const base = { hasPassword: true, passwordGiven: false, passwordOk: false, passValid: false, now: NOW };
  check(sudoVerdict(base).ok === false && (sudoVerdict(base) as { reason: string }).reason === 'password-needed', 'sudo: an old sign-in with a password account asks for it');
  check(JSON.stringify(sudoVerdict({ ...base, passwordGiven: true, passwordOk: true })) === '{"ok":true,"grant":true}', 'sudo: the right password passes and grants a pass');
  check((sudoVerdict({ ...base, passwordGiven: true }) as { reason: string }).reason === 'password', 'sudo: a wrong password is refused, even with a fresh sign-in', sudoVerdict({ ...base, passwordGiven: true, authAtMs: NOW }));
  check(sudoVerdict({ ...base, authAtMs: NOW - 9 * 60_000 }).ok && !sudoVerdict({ ...base, authAtMs: NOW - 11 * 60_000 }).ok, 'sudo: a sign-in within 10 minutes passes, after that it does not');
  check(!sudoVerdict({ ...base, authAtMs: NOW + 5 * 60_000 }).ok, 'sudo: a sign-in time in the future is not trusted');
  const oauth = { ...base, hasPassword: false };
  check((sudoVerdict(oauth) as { reason: string }).reason === 'recent-sign-in' && (sudoVerdict({ ...oauth, passwordGiven: true }) as { reason: string }).reason === 'recent-sign-in', 'sudo: Google/GitHub-only accounts are asked to sign in again, typing a password does nothing');
  check(sudoVerdict({ ...oauth, authAtMs: NOW - 60_000 }).ok, 'sudo: and pass after a fresh sign-in');
  const p = sudoPass('u1', NOW, 'k');
  check(sudoPassValid(p, 'u1', NOW + 60_000, 'k') && sudoVerdict({ ...base, passValid: true }).ok, 'sudo: a pass works for its account in its window');
  check(!sudoPassValid(p, 'u2', NOW, 'k') && !sudoPassValid(p, 'u1', NOW + SUDO_WINDOW_MS + 1, 'k') && !sudoPassValid(p, 'u1', NOW, 'other'), 'sudo: not for another account, after the window, or under another secret');
  const [uid, , sig] = p.split('.');
  check(!sudoPassValid(`${uid}.${NOW + 3600_000}.${sig}`, 'u1', NOW, 'k') && !sudoPassValid(`${uid}.${NOW + SUDO_WINDOW_MS}.x`, 'u1', NOW, 'k') && !sudoPassValid(undefined, 'u1', NOW, 'k'), 'sudo: a stretched or forged pass is refused');
}

keys();
sudo();
replays();
creating();
using();
paging();
webhooks();
process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
