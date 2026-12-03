// The Publisher card's words: its status line in every state, quiet hours and
// times, "ago" labels and a draft's title per platform.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/social/__checks__/publisher.check.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
// publisherWords imports '../availability' without the extension, as the app does.
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const W = await import('../publisherWords.ts');

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const base = { enabled: true, paused: false, pending: 0, autoAccounts: 0, draftAccounts: 1 };

t('status: off, paused, drafting, autopilot, every account off', () => {
  assert.equal(W.workerStatus({ ...base, enabled: false }).label, 'Off');
  assert.match(W.workerStatus({ ...base, enabled: false }).line, /Nothing is posted without your approval/);
  assert.equal(W.workerStatus({ ...base, paused: true, autoAccounts: 2 }).label, 'Paused');
  assert.deepEqual([W.workerStatus({ ...base, pending: 3 }).label, W.workerStatus({ ...base, pending: 3 }).line], ['Drafting', 'Drafts for your approval. 3 waiting for you.']);
  assert.equal(W.workerStatus({ ...base, autoAccounts: 1 }).line, 'Autopilot on 1 account. Nothing waiting for you.');
  assert.match(W.workerStatus({ ...base, draftAccounts: 0 }).line, /Every account is set to Off/);
});

t('no accounts: Connect names the ready platforms, Coming soon when none is ready', () => {
  assert.deepEqual(W.noAccountsLine([{ name: 'YouTube', state: 'not-set-up' }, { name: 'TikTok', state: 'not-set-up' }]).kind, 'soon');
  assert.match(W.noAccountsLine([{ name: 'YouTube', state: 'not-set-up' }]).text, /^Publishing to your accounts is coming soon to Cue\./);
  assert.equal(W.noAccountsLine(undefined).kind, 'soon');
  assert.doesNotMatch(W.noAccountsLine([]).text, /Settings|server/);
  assert.deepEqual(W.noAccountsLine([{ name: 'YouTube', state: 'ready' }, { name: 'TikTok', state: 'not-set-up' }]), { kind: 'connect', text: 'Connect YouTube in Settings > Publishing accounts first.' });
  assert.equal(W.noAccountsLine([{ name: 'YouTube', state: 'ready' }, { name: 'TikTok', state: 'ready' }, { name: 'X', state: 'ready' }]).text, 'Connect YouTube, TikTok or X in Settings > Publishing accounts first.');
});

t('times and quiet hours', () => {
  assert.equal(W.hhmm(22 * 60), '22:00');
  assert.equal(W.hhmm(8 * 60 + 5), '08:05');
  assert.equal(W.toMinute('07:30'), 450);
  assert.equal(W.toMinute('7:30'), null);
  assert.equal(W.toMinute('24:00'), null);
  assert.equal(W.quietLine({ on: true, startMinute: 1320, endMinute: 480 }), 'Quiet hours 22:00 to 08:00');
  assert.equal(W.quietLine({ on: false, startMinute: 0, endMinute: 0 }), 'No quiet hours');
});

t('ago labels and draft titles', () => {
  const now = Date.UTC(2026, 11, 1, 12);
  assert.equal(W.agoLabel(new Date(now - 30_000).toISOString(), now), 'just now');
  assert.equal(W.agoLabel(new Date(now - 5 * 60_000).toISOString(), now), '5 min ago');
  assert.equal(W.agoLabel(new Date(now - 3 * 3600_000).toISOString(), now), '3 h ago');
  assert.equal(W.draftTitle('youtube', { title: 'A title' }, 'clip'), 'A title');
  assert.equal(W.draftTitle('tiktok', { caption: 'A caption' }, 'clip'), 'A caption');
  assert.equal(W.draftTitle('tiktok', { caption: ' ' }, 'clip'), 'clip');
});

console.log(`${passed} passed`);
