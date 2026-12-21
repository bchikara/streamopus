/**
 * Support chat rules (services/support/supportRules.ts): message and email
 * validation, what diagnostics survive, the message cap and when the team is
 * emailed again. Pure: no database, no env.
 *
 *   run: npx tsx src/services/support/__checks__/support-rules.check.ts
 */
import {
  SUPPORT_BODY_MAX, SUPPORT_MAX_MESSAGES, TEAM_NOTIFY_GAP_MS,
  appendAllowed, contextLines, isSignedInAccount, parseBody, parseCreate, realEmail, replyAddress, sanitizeContext, shouldNotifyTeam,
} from '../supportRules';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

// Message body.
check(parseBody('  hi  ').value === 'hi', 'body is trimmed');
check(Boolean(parseBody('   ').error) && Boolean(parseBody(undefined).error) && Boolean(parseBody(42).error), 'empty or not text is refused');
check(Boolean(parseBody('x'.repeat(SUPPORT_BODY_MAX + 1)).error) && parseBody('x'.repeat(SUPPORT_BODY_MAX)).value !== undefined, 'length cap');

// Emails.
check(realEmail(' Ana@Mail.com ') === 'ana@mail.com', 'a real address is normalised');
check(realEmail('g-123@guest.cue.invalid') === undefined, 'a guest identity is not a reply address');
check(realEmail('a@b.test') === undefined && realEmail('nope') === undefined && realEmail({ $gt: '' }) === undefined, 'test domains, junk and operators are not addresses');
check(replyAddress({ email: 'host@mail.com', provider: 'local' }, 'other@mail.com') === 'host@mail.com', 'the account email wins');
check(replyAddress({ email: 'g@guest.cue.invalid', provider: 'guest' }, 'typed@mail.com') === 'typed@mail.com', 'a guest uses the address they typed');
check(replyAddress({ email: 'g@guest.cue.invalid', provider: 'guest' }) === undefined, 'a guest with nothing typed has no reply address');
check(replyAddress(null, undefined) === undefined, 'no account, nothing typed');
check(replyAddress({ email: 'e2e-host@test.local', provider: 'local' }) === 'e2e-host@test.local', 'a signed-in account on a test domain still gets the reply');
check(replyAddress({ email: 'x@guest.cue.invalid', provider: 'local' }, 'typed@mail.com') === 'typed@mail.com', 'an .invalid account email is never a reply address');
check(isSignedInAccount({ provider: 'local' }) && isSignedInAccount({ provider: 'google' }) && isSignedInAccount({}), 'password and OAuth accounts are signed in');
check(!isSignedInAccount({ provider: 'guest' }) && !isSignedInAccount(null), 'a guest, or no account, is not');

// Diagnostics.
const id = 'a'.repeat(24);
const ctx = sanitizeContext({
  page: 'green-room', sessionId: id, role: 'guest', browser: 'Chrome 131', os: 'macOS', device: 'desktop', screen: '1440x900',
  language: 'en-US', online: true, checks: { camera: true, micHeard: false, headphones: null, uplinkMbps: 12.345, permission: 'granted', deviceLabel: 'secret' },
  cookie: 'leak', userAgent: 'x'.repeat(500),
});
check(ctx?.page === 'green-room' && ctx?.sessionId === id && ctx?.role === 'guest', 'page, session and role kept', ctx);
check(ctx?.checks?.camera === true && ctx?.checks?.micHeard === false && ctx?.checks?.headphones === null && ctx?.checks?.uplinkMbps === 12.3, 'checks kept and rounded', ctx?.checks);
check(!('cookie' in (ctx ?? {})) && !('userAgent' in (ctx ?? {})) && !('deviceLabel' in (ctx?.checks ?? {})), 'unknown fields dropped');
const odd = sanitizeContext({ page: 'admin', sessionId: { $ne: 1 }, role: 'owner', browser: 'B'.repeat(200), checks: { camera: 'yes', uplinkMbps: -1, permission: 'root' } });
check(odd?.page === undefined && odd?.sessionId === undefined && odd?.role === undefined, 'unknown page, role and a non-id session dropped', odd);
check(odd?.browser?.length === 60 && odd?.checks === undefined, 'long text capped, bad checks dropped', odd);
check(sanitizeContext(null) === undefined && sanitizeContext([]) === undefined && sanitizeContext({}) === undefined, 'nothing usable: no context');
check(sanitizeContext({ browser: 'Chrome\u0000\u001b[31m' })?.browser === 'Chrome  [31m', 'control characters removed');

// Create body.
const created = parseCreate({ body: 'My mic is not working', context: { page: 'studio' }, replyEmail: '' });
check(created.value?.body === 'My mic is not working' && created.value?.context?.page === 'studio' && created.value?.replyEmail === undefined, 'create: body and context; empty email ignored', created);
check(Boolean(parseCreate({ body: 'hi', replyEmail: 'not-an-email' }).error), 'create: a typed bad email is refused');
check(parseCreate({ body: 'hi', replyEmail: 'me@mail.com' }).value?.replyEmail === 'me@mail.com', 'create: a typed email kept');
check(parseCreate({ body: 'hi' }).value?.context === undefined, 'create: diagnostics off sends no context');

// Rate rules.
const msgs = (n: number) => ({ messages: Array.from({ length: n }, () => ({ from: 'person' })) });
check(appendAllowed(msgs(SUPPORT_MAX_MESSAGES - 1)) === null && appendAllowed(msgs(SUPPORT_MAX_MESSAGES)) === 'too-many', 'message cap');
const now = new Date('2026-11-25T12:00:00Z');
check(shouldNotifyTeam({ isNew: true, teamNotifiedAt: now, now }), 'a new thread always emails');
check(shouldNotifyTeam({ isNew: false, teamNotifiedAt: null, now }), 'a follow-up with no earlier email emails');
check(!shouldNotifyTeam({ isNew: false, teamNotifiedAt: new Date(now.getTime() - TEAM_NOTIFY_GAP_MS + 1000), now }), 'a quick follow-up rides on the last email');
check(shouldNotifyTeam({ isNew: false, teamNotifiedAt: new Date(now.getTime() - TEAM_NOTIFY_GAP_MS), now }), 'a later follow-up emails again');

// Lines the team reads.
const lines = contextLines(ctx);
check(lines.includes('Camera working: yes') && lines.includes('Mic heard sound: no') && lines.includes('Headphones: not checked') && lines.includes('Upload speed: 12.3 Mbps'), 'context lines', lines);
check(contextLines(undefined)[0].startsWith('No diagnostics'), 'diagnostics off says so');

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
