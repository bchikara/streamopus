// Standalone check: workspace invites and producer invite lists find accounts stored under the old
// Gmail-normalised form (utils/authRules.ts inviteMatchesAccount, workspaceRoles.ts acceptVerdict,
// producerSeat.ts isInvitedProducer).
//
//   run (from backend/):  npx tsx src/utils/__checks__/invite-legacy.check.ts

import { inviteMatchesAccount } from '../authRules';
import { acceptVerdict } from '../workspaceRoles';
import { isInvitedProducer, producerSeat } from '../producerSeat';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const now = Date.UTC(2026, 10, 27);
const invite = (email: string) => ({ email, expiresAt: new Date(now + 86_400_000), revokedAt: null, acceptedAt: null });

// The matcher
t('exact address matches', inviteMatchesAccount('sam@cue.dev', 'sam@cue.dev'));
t('case and spaces do not matter', inviteMatchesAccount(' Sam@Cue.dev ', 'sam@cue.dev'));
t('dotted Gmail invite finds the old stored form', inviteMatchesAccount('john.doe@gmail.com', 'johndoe@gmail.com'));
t('+tag Gmail invite finds the old stored form', inviteMatchesAccount('john.doe+shows@gmail.com', 'johndoe@gmail.com'));
t('googlemail invite finds the old gmail form', inviteMatchesAccount('john.doe@googlemail.com', 'johndoe@gmail.com'));
t('Outlook +tag invite finds the old stored form', inviteMatchesAccount('sam+x@outlook.com', 'sam@outlook.com'));
t('a different person does not match', !inviteMatchesAccount('jane.doe@gmail.com', 'johndoe@gmail.com'));
t('non-Gmail dots stay significant', !inviteMatchesAccount('john.doe@cue.dev', 'johndoe@cue.dev'));
t('a raw-stored account still matches its own raw invite', inviteMatchesAccount('john.doe@gmail.com', 'john.doe@gmail.com'));
t('an account stored raw is not matched by the stripped form', !inviteMatchesAccount('johndoe@gmail.com', 'john.doe@gmail.com'));

// Workspace invites
t('workspace: legacy account accepts a dotted invite', acceptVerdict(invite('John.Doe@gmail.com'), { email: 'johndoe@gmail.com', emailVerified: true }, now).ok);
const wrong = acceptVerdict(invite('jane@gmail.com'), { email: 'johndoe@gmail.com', emailVerified: true }, now);
t('workspace: someone else is still refused', !wrong.ok && wrong.reason === 'wrong-email');
const unverified = acceptVerdict(invite('john.doe@gmail.com'), { email: 'johndoe@gmail.com', emailVerified: false }, now);
t('workspace: unverified legacy account is still refused', !unverified.ok && unverified.reason === 'unverified');

// Producer invite lists
const list = [{ email: 'john.doe@gmail.com', role: 'producer' }, { email: 'guest.person@gmail.com', role: 'guest' }];
t('producer: legacy account counts as invited', isInvitedProducer({ signedIn: true, provider: 'local', email: 'johndoe@gmail.com', emailVerified: true }, list));
const seat = producerSeat({ signedIn: true, provider: 'google', email: 'johndoe@gmail.com', emailVerified: true }, list);
t('producer: seat is via invite', seat.allow && seat.via === 'invite');
t('producer: a guest-role invite is not a producer invite', !isInvitedProducer({ signedIn: true, provider: 'local', email: 'guestperson@gmail.com', emailVerified: true }, list));
t('producer: unverified legacy account is not invited', !isInvitedProducer({ signedIn: true, provider: 'local', email: 'johndoe@gmail.com', emailVerified: false }, list));
t('producer: guest identity is never invited', !isInvitedProducer({ signedIn: true, provider: 'guest', email: 'johndoe@gmail.com', emailVerified: true }, list));

process.stdout.write(`invite-legacy: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
