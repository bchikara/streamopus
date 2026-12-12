/**
 * Sponsorships, the pure parts: deal input (brand needed, whole cents, only
 * http(s) links without credentials, own show ids only by shape), the deal
 * state (paid, overdue, due soon), and the disclosure line: added first,
 * never doubled when the words already disclose, the sponsor's link kept,
 * one text field per platform.
 *
 *   run: npx tsx src/utils/payments/__checks__/sponsor-rules.check.ts
 */
import { applySponsor, cleanLink, dealState, sanitizeDeal, saysSponsored, sponsorLine, withSponsorLine, SPONSOR_TEXT_KEY } from '../sponsorRules';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const D = 86_400_000;
const ok = sanitizeDeal({ brand: ' Acme ', deliverables: '60 s read, 2 posts', dueAt: '2027-01-10', amount: 150000, currency: 'usd', paid: false, link: 'https://acme.test/cue', sessionIds: ['6af40471c845a38a4dc6ee15'] }, null);
check(typeof ok !== 'string' && ok.brand === 'Acme' && ok.dueAt === Date.UTC(2027, 0, 10) && ok.amount === 150000 && ok.link === 'https://acme.test/cue', 'valid deal', ok);
check(typeof sanitizeDeal({ brand: '' }, null) === 'string', 'brand needed');
check(typeof sanitizeDeal({ brand: 'x', amount: 1.5 }, null) === 'string', 'whole cents');
check(typeof sanitizeDeal({ brand: 'x', link: 'javascript:alert(1)' }, null) === 'string', 'javascript link refused');
check(typeof sanitizeDeal({ brand: 'x', sessionIds: ['../x'] }, null) === 'string', 'show ids by shape');
check(typeof sanitizeDeal({ brand: 'x', userId: 'y' }, null) === 'string', 'unknown keys refused');
check(cleanLink('https://u:p@acme.test') === null && cleanLink('') === '' && cleanLink('ftp://x') === null, 'links: no credentials, http(s) only');
if (typeof ok !== 'string') {
  const paid = sanitizeDeal({ paid: true }, ok);
  check(typeof paid !== 'string' && paid.paid && paid.brand === 'Acme', 'mark paid keeps the rest');
}

const now = Date.UTC(2027, 0, 1);
check(dealState({ paid: true, dueAt: now - D }, now) === 'paid', 'paid wins');
check(dealState({ paid: false, dueAt: now - D }, now) === 'overdue', 'overdue');
check(dealState({ paid: false, dueAt: now + 3 * D }, now) === 'due-soon', 'due soon');
check(dealState({ paid: false, dueAt: null }, now) === 'open', 'no date: open');

const s = { brand: 'Acme', link: 'https://acme.test/cue' };
check(sponsorLine(s) === '#ad Paid partnership with Acme: https://acme.test/cue', 'the line names the brand and the link');
check(withSponsorLine('Great episode', s).startsWith('#ad Paid partnership with Acme') && withSponsorLine('Great episode', s).endsWith('Great episode'), 'line first, words kept');
const reworded = withSponsorLine('Sponsored by Acme. Great episode', s);
check(reworded === 'Sponsored by Acme. Great episode\n\nhttps://acme.test/cue', 'own wording kept, link added once', reworded);
check(withSponsorLine(withSponsorLine('x', s), s) === withSponsorLine('x', s), 'never doubled');
check(saysSponsored('#ad') && saysSponsored('A #sponsored post') && !saysSponsored('ad hoc #adventure'), 'disclosure words');
check(withSponsorLine('', { brand: null, link: '' }) === '#ad Paid partnership', 'an unnamed sponsor read still discloses');
const yt = applySponsor('youtube', { title: 'T', description: 'D' }, s);
check(typeof yt.description === 'string' && (yt.description as string).startsWith('#ad') && yt.title === 'T', 'YouTube description');
check(Object.keys(SPONSOR_TEXT_KEY).sort().join() === 'facebook,instagram,linkedin,tiktok,x,youtube', 'every publish platform has a text field');
check((applySponsor('x', { text: 'hi' }, null).text as string) === 'hi', 'not sponsored: unchanged');

process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
