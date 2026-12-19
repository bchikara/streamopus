// Run: node --experimental-strip-types lib/meeting/__checks__/assistant-view.check.mjs
// The live meeting assistant panel's rules (lib/meeting/assistant.ts): answers merged newest last
// and bounded; the note under a rules answer (not set up, failed, limit) and none under an AI one;
// why the box is closed; failure lines; clip format and the tap-versus-question rule.
import { aiNote, clipMime, clipWorthSending, closedLine, failureLine, mergeAsk, VOICE_MIN_MS } from '../assistant.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const a = (id, at) => ({ id, at, question: 'q', via: 'text', mode: 'rules', intent: 'search', answer: '', items: [], past: [], shared: false });
const merged = mergeAsk([a('x', 2), a('y', 1)], a('z', 3));
ok('merge: oldest first, newest last', merged.map((m) => m.id).join() === 'y,x,z', merged);
ok('merge: replaces the same id', mergeAsk([a('x', 1)], { ...a('x', 1), shared: true }).length === 1 && mergeAsk([a('x', 1)], { ...a('x', 1), shared: true })[0].shared);
ok('merge: keeps 30', mergeAsk(Array.from({ length: 30 }, (_, i) => a(`k${i}`, i)), a('new', 99)).length === 30);

ok('note: none under an AI answer', aiNote({ mode: 'ai', ai: 'answer' }) === null);
ok('note: rules answer', /transcript/.test(aiNote({ mode: 'rules', ai: 'not-set-up' })));
ok('note: AI failed', /did not answer/.test(aiNote({ mode: 'rules', ai: 'failed' })));
ok('note: limit', /used up/.test(aiNote({ mode: 'rules', ai: 'limit' })));

const s = { settings: { enabled: true, who: 'everyone' }, canAsk: true, signedIn: true };
ok('closed: open', closedLine(s) === null);
ok('closed: off', /turned the assistant off/.test(closedLine({ ...s, canAsk: false, settings: { enabled: false, who: 'everyone' } })));
ok('closed: guest link', /Sign in/.test(closedLine({ ...s, canAsk: false, signedIn: false })));
ok('closed: host only', /only the host/.test(closedLine({ ...s, canAsk: false, settings: { enabled: true, who: 'host' } })));

ok('failure: offline', /Cannot reach/.test(failureLine(0)));
ok('failure: rate limit', /a lot/.test(failureLine(429)));
ok('failure: no words', /did not catch/.test(failureLine(422, 'no-words')));
ok('failure: transcriber down', /Type it instead/.test(failureLine(503, 'transcriber-down')));
ok('failure: refused passes the server line', failureLine(403, 'not-allowed', 'Only the host') === 'Only the host');

ok('clip: prefers webm opus', clipMime(() => true) === 'audio/webm;codecs=opus');
ok('clip: safari mp4', clipMime((t) => t === 'audio/mp4') === 'audio/mp4');
ok('clip: none', clipMime(() => false) === null);
ok('clip: a tap is not sent', !clipWorthSending(VOICE_MIN_MS - 1, 5000) && clipWorthSending(VOICE_MIN_MS + 1, 5000) && !clipWorthSending(5000, 10));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
