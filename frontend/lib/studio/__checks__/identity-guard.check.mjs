// Run: node --experimental-strip-types lib/studio/__checks__/identity-guard.check.mjs
// A studio tab rejoins only as the account it joined as; another account or a
// duplicate-identity drop stops it with one line instead of a reconnect loop.
import { identityDecision, removalMessage, userIdOfToken } from '../identityGuard.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };

t('same account rejoins', identityDecision({ joinedUserId: 'H', currentUserId: 'H' }), 'rejoin');
t('another account stops', identityDecision({ joinedUserId: 'H', currentUserId: 'Y' }), 'stop-identity-changed');
t('signed out stops', identityDecision({ joinedUserId: 'H', currentUserId: null }), 'stop-identity-changed');
t('not joined yet rejoins', identityDecision({ joinedUserId: null, currentUserId: 'Y' }), 'rejoin');
t('duplicate identity stops as replaced', identityDecision({ joinedUserId: 'H', currentUserId: 'H', duplicateIdentity: true }), 'stop-replaced');

const jwt = (payload) => `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;
t('token names its user', userIdOfToken(jwt({ userId: 'abc' })), 'abc');
t('sub works too', userIdOfToken(jwt({ sub: 'def' })), 'def');
t('no token, no user', userIdOfToken(null), null);
t('garbage, no user', userIdOfToken('nope'), null);

t('message names the account now', removalMessage('identity-changed', 'Yash'), 'You joined as Yash in another tab of this browser, so this window was signed out of the studio. Reload to continue as Yash.');
t('replaced message', removalMessage('replaced', null), 'You opened the studio in another window, so this one left the room.');
t('meeting full message: calm, no plan talk', removalMessage('meeting-full', null), 'This meeting is full. You can try again when someone leaves.');

if (fail) { console.log(`${fail} failed`); process.exit(1); }
