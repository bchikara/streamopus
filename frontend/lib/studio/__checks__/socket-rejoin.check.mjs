// Run: node --experimental-strip-types lib/studio/__checks__/socket-rejoin.check.mjs
// What the studio does when its socket connects again (lib/studio/socketRejoin.ts).
import { socketRejoinDecision } from '../socketRejoin.ts';
import { identityDecision } from '../identityGuard.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };
const base = { wasDisconnected: true, sessionId: 'S1', stopped: false, joinedUserId: 'U1', currentUserId: 'U1' };

t('reconnect as the same person rejoins', socketRejoinDecision(base), 'rejoin');
t('first connect is the join flow, not a rejoin', socketRejoinDecision({ ...base, wasDisconnected: false }), 'none');
t('not in a studio: nothing to rejoin', socketRejoinDecision({ ...base, sessionId: null }), 'none');
t('left on purpose: no rejoin', socketRejoinDecision({ ...base, sessionId: null, joinedUserId: 'U1' }), 'none');
t('stopped tab never rejoins', socketRejoinDecision({ ...base, stopped: true }), 'none');
t('account changed in another tab: stop', socketRejoinDecision({ ...base, currentUserId: 'U2' }), 'stop-identity-changed');
t('account unreadable: rejoin (server checks the token)', socketRejoinDecision({ ...base, currentUserId: null }), 'rejoin');
t('stopped wins over a changed account', socketRejoinDecision({ ...base, stopped: true, currentUserId: 'U2' }), 'none');
for (const [joined, current] of [['U1', 'U1'], ['U1', 'U2'], [null, 'U2']]) {
  const want = identityDecision({ joinedUserId: joined, currentUserId: current }) === 'rejoin' ? 'rejoin' : 'stop-identity-changed';
  t(`agrees with the identity guard (${joined} -> ${current})`, socketRejoinDecision({ ...base, joinedUserId: joined, currentUserId: current }), want);
}
process.exit(fail ? 1 : 0);
