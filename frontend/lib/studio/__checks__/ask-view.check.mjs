// Run: node --experimental-strip-types lib/studio/__checks__/ask-view.check.mjs
// What the studio address shows someone with no seat after each Ask to join answer (lib/studio/askView.ts).
import { viewOfAnswer } from '../askView.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };
const a = (status, body) => ({ status, body });

ok('asked: waiting', viewOfAnswer(a(202, { status: 'waiting' }), false) === 'waiting');
ok('already on the crew: admitted', viewOfAnswer(a(200, { status: 'admitted' }), false) === 'admitted');
ok('let in while waiting: admitted', viewOfAnswer(a(200, { status: 'admitted' }), true) === 'admitted');
ok('turned away: denied', viewOfAnswer(a(200, { status: 'denied' }), true) === 'denied');
ok('asking again while held off: denied', viewOfAnswer(a(403, { status: 'denied' }), false) === 'denied');
ok('refused: one calm line, no reason', viewOfAnswer(a(403, { status: 'unavailable' }), false) === 'unavailable');
ok('a link guest identity: sign in', viewOfAnswer(a(403, { status: 'needs-account' }), false) === 'needs-account');
ok('rate limited: try later', viewOfAnswer(a(429, { status: 'slow-down' }), false) === 'busy');
ok('rate limited without a body: try later', viewOfAnswer(a(429, null), false) === 'busy');
ok('waiting list full: try later', viewOfAnswer(a(503, { status: 'full' }), false) === 'busy');
ok('never asked: the Ask button', viewOfAnswer(a(200, { status: 'none' }), false) === 'idle');
ok('ask lapsed or ended while waiting: ask again', viewOfAnswer(a(200, { status: 'none' }), true) === 'lapsed');
ok('lost connection while waiting: keep waiting', viewOfAnswer(a(0, null), true) === 'waiting');
ok('lost connection before asking: the Ask button', viewOfAnswer(a(0, null), false) === 'idle');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
