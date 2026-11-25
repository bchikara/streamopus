// Run: node --experimental-strip-types lib/studio/__checks__/join-mode.check.mjs
// The join page never switches accounts silently, and the producer link needs a real account.
import { joinMode } from '../joinMode.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };
const host = { name: 'Vipul', role: 'host', guestAccount: false };
const producer = { name: 'Pat', role: 'producer', guestAccount: false };
const guestAcct = { name: 'Yash', role: 'guest', guestAccount: true };
const realNew = { name: 'Rita', role: null, guestAccount: false };

t('host opening the guest link is told, not switched', joinMode(false, true, host).kind, 'already-crew');
t('host opening the producer link is told too', joinMode(true, true, host).kind, 'already-crew');
t('producer opening the guest link is told', joinMode(false, true, producer).kind, 'already-crew');
t('producer opening the producer link continues', joinMode(true, true, producer).kind, 'member');
t('signed out on the producer link must sign in', joinMode(true, false, null).kind, 'producer-sign-in');
t('guest account on the producer link must sign in', joinMode(true, true, guestAcct).kind, 'producer-sign-in');
t('guest account name is shown', joinMode(true, true, guestAcct).guestName, 'Yash');
t('real account on the producer link continues', joinMode(true, true, realNew).kind, 'member');
t('signed out on the guest link types a name', joinMode(false, false, null).kind, 'guest');
t('guest account on the guest link continues', joinMode(false, true, guestAcct).kind, 'member');

if (fail) { console.log(`${fail} failed`); process.exit(1); }
