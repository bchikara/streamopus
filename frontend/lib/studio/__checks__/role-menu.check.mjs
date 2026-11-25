// Run: node --experimental-strip-types lib/studio/__checks__/role-menu.check.mjs
// The host's role menu: never while recording, producers need a real account and a free seat.
import { NEEDS_ACCOUNT, RECORDING_HINT, roleMenuItems, roleNotice } from '../roleMenu.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };
const seats = { used: 0, limit: 3, enforced: true, planName: 'Pro' };

const guest = roleMenuItems({ role: 'guest', recording: false, realAccount: true, seats });
t('signed-in guest: Make producer', guest.map((x) => `${x.label}:${x.disabled}`).join(','), 'Make producer:false');

const recording = roleMenuItems({ role: 'guest', recording: true, realAccount: true, seats });
t('recording: disabled', recording[0].disabled, true);
t('recording: hint', recording[0].hint, RECORDING_HINT);

const anon = roleMenuItems({ role: 'guest', recording: false, realAccount: false, seats });
t('account-free guest: needs an account', anon[0].hint, NEEDS_ACCOUNT);
t('account-free guest: disabled', anon[0].disabled, true);
t('account-free guest: copy link offered', anon[1].action, 'copy-producer-link');

const full = roleMenuItems({ role: 'guest', recording: false, realAccount: true, seats: { ...seats, used: 3 } });
t('seats full: disabled', full[0].disabled, true);
t('seats full: plan named', full[0].hint, 'Producer limit reached on the Pro plan');
t('seats full but not enforced: allowed', roleMenuItems({ role: 'guest', recording: false, realAccount: true, seats: { ...seats, used: 9, enforced: false } })[0].disabled, false);
t('account unknown yet: wait', roleMenuItems({ role: 'guest', recording: false, realAccount: null, seats })[0].disabled, true);

const producer = roleMenuItems({ role: 'producer', recording: false, realAccount: true, seats });
t('producer: Make guest', producer[0].label, 'Make guest');
t('producer while recording: disabled', roleMenuItems({ role: 'producer', recording: true, realAccount: true, seats })[0].disabled, true);
t('notice for a new producer', roleNotice('producer').startsWith('The host made you a producer'), true);
t('notice for a new guest', roleNotice('guest').startsWith('The host made you a guest'), true);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
