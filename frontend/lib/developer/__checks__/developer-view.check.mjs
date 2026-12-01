// Settings > Developer words: the masked key, state chips, last use with the
// country, which permissions a person may tick, and the delivery log lines.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/developer/__checks__/developer-view.check.mjs
import assert from 'node:assert/strict';
const V = await import('../view.ts');

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const NOW = Date.UTC(2026, 11, 1, 12);
const iso = (ms) => new Date(ms).toISOString();

t('payload: indented JSON, raw text kept as it came', () => {
  assert.equal(V.prettyPayload('{"id":"evt_1","data":{"a":1}}'), '{\n  "id": "evt_1",\n  "data": {\n    "a": 1\n  }\n}');
  assert.equal(V.prettyPayload('not json'), 'not json');
});

t('attempts: resent ones say so, with the answer and time', () => {
  assert.equal(V.attemptLine({ at: '', status: 200, durationMs: 140, manual: true }), 'Resent · Answered 200 · 140 ms');
  assert.equal(V.attemptLine({ at: '', status: null, error: 'The endpoint did not answer within 10 seconds.', durationMs: 10000 }), 'Sent · The endpoint did not answer within 10 seconds. · 10.0 s');
});

t('key: prefix and last four only', () => {
  assert.equal(V.maskedKey({ prefix: 'cue_live_AbCd', last4: 'wxyz' }), 'cue_live_AbCd…wxyz');
});

t('chips: revoked, expired, soon, none', () => {
  assert.equal(V.keyChip({ state: 'revoked', expiresAt: null }, NOW)?.label, 'Revoked');
  assert.equal(V.keyChip({ state: 'expired', expiresAt: iso(NOW - 1) }, NOW)?.label, 'Expired');
  assert.equal(V.keyChip({ state: 'active', expiresAt: iso(NOW + 86_400_000) }, NOW)?.label, 'Expires in 1 day');
  assert.match(V.keyChip({ state: 'active', expiresAt: iso(NOW + 40 * 86_400_000) }, NOW)?.label ?? '', /^Expires [A-Z][a-z]{2} \d+$/);
  assert.equal(V.keyChip({ state: 'active', expiresAt: null }, NOW), null);
});

t('last used: never, minutes with country, days', () => {
  assert.equal(V.lastUsedLine({ lastUsedAt: null, lastUsedCountry: null }, NOW), 'Never used');
  assert.equal(V.lastUsedLine({ lastUsedAt: iso(NOW - 5 * 60_000), lastUsedCountry: 'DE' }, NOW), 'Used 5 min ago from DE');
  assert.equal(V.lastUsedLine({ lastUsedAt: iso(NOW - 2 * 86_400_000), lastUsedCountry: null }, NOW), 'Used 2 days ago');
});

t('permissions: viewers read, webhooks need owner or admin', () => {
  const viewer = { canWrite: false, canWorkspaceKeys: false };
  const editor = { canWrite: true, canWorkspaceKeys: false };
  const admin = { canWrite: true, canWorkspaceKeys: true };
  const [read, write] = V.SCOPE_GROUPS;
  assert.ok(read.scopes.every((s) => V.scopeAllowed(s, viewer)));
  assert.ok(write.scopes.every((s) => !V.scopeAllowed(s, viewer)));
  assert.deepEqual(write.scopes.map((s) => V.scopeAllowed(s, editor)), [true, false]);
  assert.ok(write.scopes.every((s) => V.scopeAllowed(s, admin)));
  assert.equal(V.SCOPE_GROUPS.flatMap((g) => g.scopes).length, 8);
});

t('deliveries: delivered, retrying, failed', () => {
  const ok = { status: 'succeeded', attempts: [{ at: iso(NOW), status: 503, durationMs: 5 }, { at: iso(NOW), status: 200, durationMs: 5 }], nextAttemptAt: null };
  assert.equal(V.deliveryLine(ok, NOW), 'Delivered · Answered 200 · 2 attempts');
  const retry = { status: 'retrying', attempts: [{ at: iso(NOW), status: 500, durationMs: 5 }], nextAttemptAt: iso(NOW + 5 * 60_000) };
  assert.equal(V.deliveryLine(retry, NOW), 'Trying again in 5 min · Answered 500');
  const bad = { status: 'failed', attempts: [{ at: iso(NOW), status: null, error: 'That address points to a private or local network, which Cue does not send to.', durationMs: 1 }], nextAttemptAt: null };
  assert.match(V.deliveryLine(bad, NOW), /^Failed · That address points to a private/);
});

t('endpoint line: calm unless failing or turned off for a reason', () => {
  assert.deepEqual(V.endpointLine({ enabled: true, disabledReason: null, failingSince: null, lastDeliveryAt: null, lastStatus: null }, NOW), { text: 'No events sent yet', problem: false });
  assert.equal(V.endpointLine({ enabled: true, disabledReason: null, failingSince: iso(NOW - 3 * 3600_000), lastDeliveryAt: iso(NOW), lastStatus: 500 }, NOW).problem, true);
  assert.equal(V.endpointLine({ enabled: false, disabledReason: null, failingSince: null, lastDeliveryAt: null, lastStatus: null }, NOW).text, 'Turned off');
});

console.log(`${passed} passed, 0 failed`);
