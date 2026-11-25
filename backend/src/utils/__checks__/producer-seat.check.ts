// Standalone check for who may take a producer seat (utils/producerSeat.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/producer-seat.check.ts
//
// Asserts: signed out and account-free guests are refused with 403 and a sign-in message; a real
// account is seated; its verified email on the invite list makes it "invited", otherwise "shared-link".

import { isInvitedProducer, producerSeat, PRODUCER_SIGN_IN_MESSAGE } from '../producerSeat';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const invites = [
  { email: 'Pro@Example.test', role: 'producer' },
  { email: 'guest@example.test', role: 'guest' },
];

const signedOut = producerSeat({ signedIn: false }, invites);
t('signed out is refused', !signedOut.allow && signedOut.status === 403 && signedOut.message === PRODUCER_SIGN_IN_MESSAGE);

const guestAccount = producerSeat({ signedIn: true, provider: 'guest', email: 'guest-1@guest.cue.invalid', emailVerified: true }, invites);
t('account-free guest is refused', !guestAccount.allow && guestAccount.status === 403);

const guestWithInvitedEmail = producerSeat({ signedIn: true, provider: 'guest', email: 'pro@example.test', emailVerified: true }, invites);
t('a guest identity never takes the seat, even with an invited address', !guestWithInvitedEmail.allow);

const real = producerSeat({ signedIn: true, provider: 'local', email: 'someone@example.test', emailVerified: true }, invites);
t('real account not on the list uses the shared link', real.allow && real.via === 'shared-link');

const invited = producerSeat({ signedIn: true, provider: 'google', email: 'pro@example.test', emailVerified: true }, invites);
t('verified invited email is the invited producer (case-insensitive)', invited.allow && invited.via === 'invite');

const unverified = producerSeat({ signedIn: true, provider: 'local', email: 'pro@example.test', emailVerified: false }, invites);
t('unverified invited email is only a shared-link seat', unverified.allow && unverified.via === 'shared-link');

t('a guest-role invite is not a producer invite', !isInvitedProducer({ signedIn: true, provider: 'local', email: 'guest@example.test', emailVerified: true }, invites));
t('no invite list: never invited', !isInvitedProducer({ signedIn: true, provider: 'local', email: 'pro@example.test', emailVerified: true }, undefined));

if (failed) {
  process.stdout.write(`${failed} failed\n`);
  process.exit(1);
}
