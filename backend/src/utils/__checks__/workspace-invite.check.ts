// Standalone check for the workspace invite link's life (utils/workspaceRoles.ts, utils/oneTimeToken.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/workspace-invite.check.ts
//
// Asserts: a new link is pending for exactly 7 days, then expired; withdrawn and used links stop
// working (used wins over withdrawn); only the invited address, verified, may take it (any case or
// spacing); the stored hash is not the token and the same token always finds the same hash.

import { hashOneTimeToken, newOneTimeToken } from '../oneTimeToken';
import { acceptVerdict, INVITE_TTL_MS, inviteExpiry, inviteState, isEmail, normEmail } from '../workspaceRoles';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 10, 25, 12);
const invite = { email: 'teammate@example.test', expiresAt: inviteExpiry(now), revokedAt: null, acceptedAt: null };
const me = { email: 'teammate@example.test', emailVerified: true };

t('a link lasts 7 days', INVITE_TTL_MS === 7 * DAY && invite.expiresAt.getTime() - now === 7 * DAY);
t('new: pending', inviteState(invite, now) === 'pending');
t('6 days 23 h later: still pending', inviteState(invite, now + 7 * DAY - 3600_000) === 'pending');
t('at 7 days: expired', inviteState(invite, now + 7 * DAY) === 'expired');
t('withdrawn: revoked', inviteState({ ...invite, revokedAt: new Date(now) }, now) === 'revoked');
t('used: accepted', inviteState({ ...invite, acceptedAt: new Date(now) }, now) === 'accepted');
t('used and later withdrawn reads as used', inviteState({ ...invite, acceptedAt: new Date(now), revokedAt: new Date(now + 1) }, now + 2) === 'accepted');

t('the invited, verified address may join', acceptVerdict(invite, me, now).ok);
t('case and spaces in the account address do not matter', acceptVerdict(invite, { email: '  TeamMate@Example.TEST ', emailVerified: true }, now).ok);
const other = acceptVerdict(invite, { email: 'someone@example.test', emailVerified: true }, now);
t('another account is refused (403, says which address)', !other.ok && other.status === 403 && other.reason === 'wrong-email' && other.message.includes('teammate@example.test'));
const unverified = acceptVerdict(invite, { email: 'teammate@example.test', emailVerified: false }, now);
t('an unverified address is refused', !unverified.ok && unverified.reason === 'unverified');
const expired = acceptVerdict(invite, me, now + 8 * DAY);
t('an expired link is refused with 410', !expired.ok && expired.status === 410 && expired.reason === 'expired');
const revoked = acceptVerdict({ ...invite, revokedAt: new Date(now) }, me, now);
t('a withdrawn link is refused with 410', !revoked.ok && revoked.status === 410 && revoked.reason === 'revoked');
const used = acceptVerdict({ ...invite, acceptedAt: new Date(now) }, me, now);
t('a used link cannot be used again', !used.ok && used.status === 410 && used.reason === 'accepted');
t('state is checked before the address (a stranger learns nothing new)', (() => { const v = acceptVerdict({ ...invite, revokedAt: new Date(now) }, { email: 'x@example.test', emailVerified: true }, now); return !v.ok && v.reason === 'revoked'; })());

const { token, hash } = newOneTimeToken();
t('the database keeps a hash, not the token', hash !== token && hash.length === 64);
t('the same token finds the same hash', hashOneTimeToken(token) === hash);
t('two links never share a token', newOneTimeToken().token !== token);

t('addresses are compared lower-case and trimmed', normEmail(' A@B.Test ') === 'a@b.test');
t('an address must look like one', isEmail('a@b.co') && !isEmail('nope') && !isEmail('a b@c.d') && !isEmail(42));

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
