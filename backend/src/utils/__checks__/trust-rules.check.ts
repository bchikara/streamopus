/**
 * Trust and safety rules (utils/trustRules.ts) and comped plans
 * (utils/billing/comp.ts), pure: report, DMCA notice and counter-notice
 * validation (every 512(c)(3) and 512(g)(3) element), business days, the
 * repeat-infringer threshold, what a view-as session may send, and Cue link
 * parsing.
 *
 *   run:   npx tsx src/utils/__checks__/trust-rules.check.ts
 */
import {
  addBusinessDays, checkCounterNotice, checkDmcaNotice, checkReport, checkStaffNote, isRepeatInfringer, linksOf,
  parseCueLink, restoreNotBefore, viewAsAllows, REPEAT_INFRINGER_STRIKES,
} from '../trustRules';
import { activeComp, withComp } from '../billing/comp';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

function reports(): void {
  check(!checkReport({}).ok, 'report: a reason is required');
  check(!checkReport({ reason: 'nonsense' }).ok, 'report: unknown reasons refused');
  check(checkReport({ reason: 'spam' }).ok, 'report: details optional for spam');
  check(!checkReport({ reason: 'other', details: 'short' }).ok, 'report: "other" needs details');
  check(!checkReport({ reason: 'spam', email: 'not-an-email' }).ok, 'report: bad email refused');
  const r = checkReport({ reason: 'harassment', details: 'x'.repeat(5000), email: ' A@B.example ', ownerId: 'x', status: 'actioned' });
  check(r.ok && r.value.details.length === 2000 && r.value.email === 'a@b.example', 'report: details capped, email trimmed and lowered');
  check(r.ok && !('status' in r.value) && !('ownerId' in r.value), 'report: extra fields are not carried (no mass assignment)');
}

const NOTICE = {
  name: 'Ada Lovelace', address: '1 Analytical Way, London', phone: '+44 20 7946 0000', email: 'ada@example.test',
  work: 'My song "Engines", released 2025', urls: 'https://app.cue.example/watch/abc\nhttps://app.cue.example/review/def', goodFaith: true, accurate: true, signature: ' ada  lovelace ',
};

function notices(): void {
  check(checkDmcaNotice(NOTICE).ok, 'dmca: a complete notice passes');
  for (const field of ['name', 'address', 'phone', 'email', 'work', 'urls', 'goodFaith', 'accurate', 'signature'] as const) {
    const r = checkDmcaNotice({ ...NOTICE, [field]: field === 'goodFaith' || field === 'accurate' ? false : '' });
    check(!r.ok && r.field === field, `dmca: ${field} is required`, r);
  }
  check(!checkDmcaNotice({ ...NOTICE, signature: 'Someone Else' }).ok, 'dmca: the signature must be the name');
  check(linksOf('https://a.example/x  javascript:alert(1) ftp://b http://c.example').length === 2, 'dmca: only http(s) links kept');
  check(linksOf(Array.from({ length: 40 }, (_, i) => `https://a.example/${i}`)).length === 20, 'dmca: at most 20 links');
  const counter = { name: 'Bo Owner', address: '2 Main St, Springfield', phone: '555 0100', email: 'bo@example.test', explanation: 'This is my own recording.', mistake: true, consent: true, signature: 'Bo Owner' };
  check(checkCounterNotice(counter).ok, 'counter: complete passes');
  check(!checkCounterNotice({ ...counter, consent: false }).ok, 'counter: consent to jurisdiction required');
  check(!checkCounterNotice({ ...counter, mistake: 'yes' }).ok, 'counter: the sworn statement must be true, not truthy');
}

function timing(): void {
  const fri = new Date('2026-12-04T12:00:00Z');
  check(addBusinessDays(fri, 1).toISOString().startsWith('2026-12-07'), 'business days skip the weekend');
  check(restoreNotBefore(fri).toISOString().startsWith('2026-12-18'), '10 business days after a Friday is the Friday two weeks on');
  check(!isRepeatInfringer(REPEAT_INFRINGER_STRIKES - 1) && isRepeatInfringer(REPEAT_INFRINGER_STRIKES), 'repeat infringer at the threshold');
  check(checkStaffNote('dismiss', '').ok && !checkStaffNote('takedown', '').ok, 'notes: required except to dismiss');
}

function viewAs(): void {
  check(viewAsAllows('GET', '/api/projects') && viewAsAllows('head', '/api/library/abc') && viewAsAllows('GET', '/api/user/profile?x=1'), 'view as: allowlisted reads allowed');
  check(viewAsAllows('OPTIONS', '/anything'), 'view as: CORS preflight allowed');
  for (const u of ['/x', '/api/user/export', '/api/social/oauth/youtube/callback', '/api/email/unsubscribe/t', '/api/admin/me', '/api/shares', '/api/content-exports/a/parts/1', '/api/exports/a/download', '/api/webinars/session/a/registrants.csv', '/api/connectors/linear/targets', '/api/livekit/egress/list', '/api/sessions/presence', '/api/sessions/PRESENCE', '/api/status', '/api/ai-providers', '/api/library/../admin/me', '/api/library/a%2F..%2Fx', '/api/library//x']) {
    check(!viewAsAllows('GET', u), `view as: GET ${u} not on the allowlist`);
  }
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) check(!viewAsAllows(m, '/api/projects'), `view as: ${m} refused`);
  check(viewAsAllows('POST', '/api/auth/view-as/end') && viewAsAllows('POST', '/api/auth/refresh?x=1'), 'view as: the two ways out');
  check(!viewAsAllows('DELETE', '/api/auth/view-as/end') && !viewAsAllows('POST', '/api/auth/view-as/end/../../users'), 'view as: nothing else, however written');
}

function links(): void {
  const token = 'a'.repeat(43);
  check(parseCueLink(`https://app.cue.example/watch/${token}`)?.kind === 'webinar', 'link: watch page');
  check(parseCueLink('https://app.cue.example/register/AbCdEfGhIjKl')?.kind === 'register', 'link: registration page');
  check(parseCueLink(`https://app.cue.example/review/${token}?t=3`)?.kind === 'review', 'link: review link');
  const ep = parseCueLink('https://api.cue.example/api/pod/abcdefgh12/e/123e4567-e89b-12d3-a456-426614174000.mp3');
  check(ep?.kind === 'episode' && ep.guid === '123e4567-e89b-12d3-a456-426614174000', 'link: episode file');
  check(parseCueLink('https://api.cue.example/api/pod/abcdefgh12/feed.xml')?.kind === 'podcast', 'link: feed');
  check(parseCueLink('https://youtube.com/watch?v=x') === null && parseCueLink('not a url') === null, 'link: anything else is not a Cue page');
}

function comps(): void {
  const now = Date.parse('2026-12-06T00:00:00Z');
  check(withComp('free', { plan: 'pro', until: new Date(now + 1000) }, now) === 'pro', 'comp: raises the plan');
  check(withComp('business', { plan: 'pro', until: null }, now) === 'business', 'comp: never lowers it');
  check(activeComp({ plan: 'pro', until: new Date(now - 1) }, now) === null && withComp('free', { plan: 'pro', until: new Date(now - 1) }, now) === 'free', 'comp: ends on its date');
}

reports(); notices(); timing(); viewAs(); links(); comps();
process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
