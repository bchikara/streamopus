// Run: node --experimental-strip-types lib/studio/__checks__/stage-patch.check.mjs
// The studio's side of a meeting's numbered stage copies (lib/studio/stagePatch.ts): a whole copy is held
// with its number; a patch applies only to the copy it names, else the tab asks again; a field set to null
// stays (only `gone` removes); a show's unnumbered state is held as it is.
import { applyStagePatch, receivePatch, receiveState } from '../stagePatch.ts';

let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };

const whole = { sessionId: 's1', hands: [], spotlight: 'g1', mix: { a: 1 }, serverNow: 1, rev: 'p1:4', copy: 'guest' };
const held = receiveState(whole);
t('a numbered copy is held with its number', held.rev, 'p1:4');
t('...and its kind', held.copy, 'guest');
t('the numbering is not part of the state', 'rev' in held.state || 'copy' in held.state, false);
t('a show\'s state has no number', receiveState({ sessionId: 's1', hands: [] }).rev, null);

const msg = { sessionId: 's1', base: 'p1:4', rev: 'p1:5', copy: 'guest', patch: { set: { hands: [{ userId: 'g2', at: 3 }], spotlight: null, serverNow: 2 }, gone: ['mix'] } };
const next = receivePatch(held, msg);
t('a matching patch applies', 'held' in next, true);
t('...the new number is held', next.held.rev, 'p1:5');
t('...changed fields are replaced', next.held.state.hands[0].userId, 'g2');
t('...a field set to null stays as null', next.held.state.spotlight, null);
t('...a field gone is removed', 'mix' in next.held.state, false);
t('...the clock moves', next.held.state.serverNow, 2);
t('the held copy is not changed in place', held.state.spotlight, 'g1');

t('a patch for another number asks again', 'refetch' in receivePatch(held, { ...msg, base: 'p1:3' }), true);
t('a patch for the other kind of copy asks again', 'refetch' in receivePatch(held, { ...msg, copy: 'crew' }), true);
t('a patch for another session asks again', 'refetch' in receivePatch(held, { ...msg, sessionId: 's2' }), true);
t('nothing held: ask for the whole state', 'refetch' in receivePatch(null, msg), true);
t('an unnumbered (show) copy never takes a patch', 'refetch' in receivePatch(receiveState({ sessionId: 's1' }), msg), true);
t('applying the same patch twice is refused the second time', 'refetch' in receivePatch(next.held, msg), true);
t('apply alone keeps the rest', applyStagePatch({ a: 1, b: 2 }, { set: { b: 3 }, gone: [] }).a, 1);

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
