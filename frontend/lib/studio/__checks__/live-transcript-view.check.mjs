// Run: node --experimental-strip-types lib/studio/__checks__/live-transcript-view.check.mjs
// The studio live transcript's view rules (lib/studio/liveTranscriptView.ts): lines merge
// once each in time order; search matches every word (accents and case ignored, speaker
// names included) without hiding lines; stepping wraps; the "n of m" label; matched words
// are marked in place without losing text; the state line.
const V = await import('../liveTranscriptView.ts');
let fail = 0;
let pass = 0;
const t = (name, ok, extra = '') => { if (ok) pass++; else fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const a = { id: 'a', userId: 'u1', name: 'Sam', startMs: 1000, endMs: 4000, text: 'The launch moves to Thursday.' };
const b = { id: 'b', userId: 'u2', name: 'Zoë', startMs: 5000, endMs: 9000, text: 'Café budget is fine, launch later.' };
const c = { id: 'c', userId: 'u1', name: 'Sam', startMs: 3000, endMs: 4500, text: 'Really.' };
const merged = V.mergeLive([a, b], [c, a]);
t('merge adds new lines once, in time order', merged.map((l) => l.id).join('') === 'acb');
t('merge with nothing new keeps the same list', V.mergeLive(merged, [a]) === merged);

t('search matches every word', V.matchIds(merged, 'launch').join('') === 'ab');
t('search needs all words', V.matchIds(merged, 'launch thursday').join('') === 'a');
t('accents and case ignored', V.matchIds(merged, 'CAFE').join('') === 'b' && V.matchIds(merged, 'zoe').join('') === 'b');
t('empty query matches nothing (nothing lit)', V.matchIds(merged, '   ').length === 0);

t('step forward wraps', V.stepMatch(2, 3, 1) === 0 && V.stepMatch(0, 3, 1) === 1);
t('step back wraps', V.stepMatch(0, 3, -1) === 2);
t('first step from none', V.stepMatch(-1, 3, 1) === 0 && V.stepMatch(-1, 3, -1) === 2);
t('no matches: -1', V.stepMatch(0, 0, 1) === -1);
t('label', V.matchLabel(1, 4, 'x') === '2 of 4' && V.matchLabel(-1, 0, 'x') === 'No matches' && V.matchLabel(0, 0, '') === '');

const pieces = V.markPieces('Café budget is fine, café later.', 'cafe');
t('marked pieces keep every character', pieces.map((p) => p.text).join('') === 'Café budget is fine, café later.');
t('both matches marked', pieces.filter((p) => p.hit).length === 2, JSON.stringify(pieces));
const overlap = V.markPieces('launching', 'launch launching');
t('overlapping terms never duplicate text', overlap.map((p) => p.text).join('') === 'launching', JSON.stringify(overlap));

t('off: says how to start and that guests see nothing', /Guests see nothing new/.test(V.stateLine(false, 'off', null, true) ?? ''));
t('not recording line', /while you record/.test(V.stateLine(true, 'not-recording', null, true) ?? ''));
t('trouble line is calm', /unavailable right now/.test(V.stateLine(true, 'ok', 'down', false) ?? ''));
t('flowing: no line', V.stateLine(true, 'ok', null, false) === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
