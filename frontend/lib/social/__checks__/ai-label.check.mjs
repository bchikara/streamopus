// The composer's AI label rules (lib/social/aiLabel.ts): which platforms use
// their field, the caption line, or the app; an AI-made video is locked on;
// an ordinary one is an option or nothing; the post list's chip.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/social/__checks__/ai-label.check.mjs
import assert from 'node:assert/strict';
const A = await import('../aiLabel.ts');

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

const D = {
  youtube: { field: 'status.containsSyntheticMedia', captionKey: null },
  tiktok: { field: 'post_info.is_aigc', onlyWhen: { key: 'mode', value: 'direct' }, captionKey: null },
  facebook: { field: 'is_ai_generated', onlyWhen: { key: 'format', value: 'reel' }, captionKey: 'description' },
  linkedin: { field: null, captionKey: 'commentary' },
};

t('how each platform takes the label', () => {
  assert.equal(A.aiHow(D.youtube, {}), 'field');
  assert.equal(A.aiHow(D.tiktok, { mode: 'direct' }), 'field');
  assert.equal(A.aiHow(D.tiktok, { mode: 'inbox' }), 'in-app');
  assert.equal(A.aiHow(D.facebook, { format: 'reel' }), 'field');
  assert.equal(A.aiHow(D.facebook, { format: 'video' }), 'caption');
  assert.equal(A.aiHow(D.linkedin, {}), 'caption');
  assert.equal(A.aiHow(undefined, {}), 'none', 'an older server that sends nothing: no row');
});

t('AI-made video: the switch is on and locked, with the reason', () => {
  const r = A.aiRow('field', true, false, 'YouTube');
  assert.deepEqual([r.kind, r.on, r.locked], ['switch', true, true]);
  assert.match(r.text, /AI avatar.*stays on/);
  assert.equal(A.aiRow('caption', true, false, 'LinkedIn').kind, 'line');
  assert.match(A.aiRow('caption', true, false, 'LinkedIn').text, /Made with an AI avatar.*not remove/);
  assert.match(A.aiRow('in-app', true, false, 'TikTok').text, /Turn on "AI-generated content" in TikTok/);
});

t('ordinary video: an optional switch where there is a field, nothing elsewhere', () => {
  const off = A.aiRow('field', false, false, 'YouTube');
  assert.deepEqual([off.kind, off.on, off.locked], ['switch', false, false]);
  assert.equal(A.aiRow('field', false, true, 'YouTube').on, true);
  assert.equal(A.aiRow('caption', false, false, 'LinkedIn').kind, 'hidden');
  assert.equal(A.aiRow('in-app', false, false, 'TikTok').kind, 'hidden');
});

t('the line: added once, rewording kept, same rule as the server', () => {
  assert.equal(A.withAiLine('New video'), 'New video\n\nMade with an AI avatar');
  assert.equal(A.withAiLine(A.withAiLine('New video')), 'New video\n\nMade with an AI avatar');
  assert.equal(A.withAiLine('An AI-generated look at my week'), 'An AI-generated look at my week');
  assert.equal(A.saysAiMade('AI tips for creators'), false);
});

t('post list chip', () => {
  assert.equal(A.aiChip({}), null);
  assert.equal(A.aiChip({ aiDisclosure: { how: 'field', field: 'made_with_ai', required: true } }).label, 'AI label');
  assert.equal(A.aiChip({ aiDisclosure: { how: 'caption', required: true } }).label, 'AI label in words');
  assert.equal(A.aiChip({ aiDisclosure: { how: 'in-app', required: true } }).label, 'Label in TikTok');
});

console.log(`${passed} passed`);
