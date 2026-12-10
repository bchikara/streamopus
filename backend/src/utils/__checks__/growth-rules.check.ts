// Growth loops and the embeddable player, pure (gap-growth-loops, stream-embed-player-chat):
// referral codes, the signed first-touch cookie, self-referral and same-card rules, the badge
// decision, the page's counts, reward timing, invite hints, embed sites and frame-ancestors,
// the export end card's ffmpeg arguments and the podcast episode's badge line.
//
//   run (from backend/):  npx tsx src/utils/__checks__/growth-rules.check.ts
//
// Pure; needs nothing running.

import {
  attributionVerdict, badgeShown, cardKeyOf, conversionVerdict, countsOf, inviteeOfHint, inviteHintOf, isCode, landingUrl,
  mailboxKey, mayHideBadge, newCode, readRef, rewardDue, signRef, visitDecision,
} from '../growthRules';
import { cleanDomains, domainSource, embedPlays, frameAncestors, viewerName } from '../embedRules';
import { drawtextEscape, endCardArgs, endCardFrames, padAudioArgs, siteOf } from '../../services/export/endCard';
import { buildFeed, type FeedShow } from '../../services/podcast/feedXml';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const SECRET = 'check-secret';
const DAY = 86_400_000;

// Codes
const c = newCode(Buffer.from([0, 1, 2, 3, 4, 5, 6, 255]));
t('code is 8 readable characters', isCode(c) && !/[01ilo]/.test(c));
t('random codes differ', newCode() !== newCode());

// The cookie
const now = Date.now();
const raw = signRef(SECRET, 'abcd2345', 'badge', now);
t('cookie reads back', readRef(SECRET, raw, now, 30 * DAY)?.code === 'abcd2345' && readRef(SECRET, raw, now, 30 * DAY)?.via === 'badge');
t('another secret refuses it', readRef('other', raw, now, 30 * DAY) === null);
t('an edited code refuses it', readRef(SECRET, raw.replace('abcd2345', 'zzzz2345'), now, 30 * DAY) === null);
t('a changed via refuses it', readRef(SECRET, raw.replace('.badge.', '.link.'), now, 30 * DAY) === null);
t('older than 30 days is gone', readRef(SECRET, raw, now + 31 * DAY, 30 * DAY) === null);
t('garbage is ignored', readRef(SECRET, 'x.y.z', now, DAY) === null && readRef(SECRET, 42, now, DAY) === null);

// First touch
t('first visit sets', visitDecision({ existing: null, codeOwnerId: 'a', visitorId: null }) === 'set');
t('a later link keeps the first', visitDecision({ existing: { code: 'abcd2345', via: 'link', atMs: now }, codeOwnerId: 'b', visitorId: null }) === 'keep');
t('your own link never sets', visitDecision({ existing: null, codeOwnerId: 'a', visitorId: 'a' }) === 'self');
t('unknown code', visitDecision({ existing: null, codeOwnerId: null, visitorId: null }) === 'unknown-code');

// Self-referral and abuse
const ok = (a: string, b: string) => attributionVerdict({ referrerId: 'r', referrerEmail: a, userId: 'u', userEmail: b });
t('different people on gmail count', ok('ann@gmail.com', 'bob@gmail.com').ok);
t('same company domain refused', !ok('ann@acme.io', 'bob@acme.io').ok);
t('same mailbox with a +tag refused', (() => { const v = ok('ann.lee@gmail.com', 'annlee+2@gmail.com'); return !v.ok && v.reason === 'same-mailbox'; })());
t('same account refused', !attributionVerdict({ referrerId: 'x', referrerEmail: 'a@b.co', userId: 'x', userEmail: 'c@d.co' }).ok);
t('mailbox key folds dots and tags', mailboxKey('A.B+x@Gmail.com') === 'ab@gmail.com');
const k1 = cardKeyOf(SECRET, 'fp_1');
t('card key is stable and not the fingerprint', k1 === cardKeyOf(SECRET, 'fp_1') && !k1.includes('fp_1'));
t('same card as referrer refused', !conversionVerdict({ cardKey: k1, referrerCards: [k1], siblingCards: [] }).ok);
t('same card as another referral refused', !conversionVerdict({ cardKey: k1, referrerCards: [], siblingCards: [k1] }).ok);
t('new card converts', conversionVerdict({ cardKey: k1, referrerCards: ['x'], siblingCards: ['y'] }).ok);
t('no fingerprint: not a conversion (fails closed)', (() => { const v = conversionVerdict({ cardKey: null, referrerCards: [], siblingCards: [] }); return !v.ok && v.reason === 'unverified'; })());

// Badge
t('free always shows', badgeShown('free', true) && badgeShown('free', false) && !mayHideBadge('free'));
t('paid shows unless off', badgeShown('pro', false) && !badgeShown('pro', true) && mayHideBadge('creator'));
t('landing url carries ref and via', landingUrl('https://app.cue.test/', 'abcd2345', 'badge') === 'https://app.cue.test/made-with-cue?ref=abcd2345&via=badge');

// Counts and rewards
const counts = countsOf(5, [{ status: 'signed-up', verified: true }, { status: 'converted', verified: true }, { status: 'refused', verified: true }, { status: 'signed-up', verified: false }]);
t('refused and unverified never count', counts.signedUp === 2 && counts.converted === 1 && counts.invited === 5);
t('invited is never below signed up', countsOf(0, [{ status: 'signed-up', verified: true }]).invited === 1);
const conv = new Date(now - 31 * DAY);
t('no reward while none is set', !rewardDue({ status: 'converted', convertedAt: conv, grantedAt: null, rewardKind: 'none', now: new Date(now), holdDays: 30 }));
t('reward due after the hold', rewardDue({ status: 'converted', convertedAt: conv, grantedAt: null, rewardKind: 'credit', now: new Date(now), holdDays: 30 }));
t('not during the hold, not twice, not refused', !rewardDue({ status: 'converted', convertedAt: new Date(now - DAY), grantedAt: null, rewardKind: 'credit', now: new Date(now), holdDays: 30 })
  && !rewardDue({ status: 'converted', convertedAt: conv, grantedAt: new Date(), rewardKind: 'credit', now: new Date(now), holdDays: 30 })
  && !rewardDue({ status: 'refused', convertedAt: conv, grantedAt: null, rewardKind: 'credit', now: new Date(now), holdDays: 30 }));

// Invite hint
const inv = [{ email: 'Guest@Example.com', role: 'guest' }, { email: 'pro@example.com', role: 'producer' }];
const hint = inviteHintOf(SECRET, 's1', ' guest@example.COM ');
t('invite key is opaque: no address in any form', hint.length === 22 && !hint.toLowerCase().includes('guest') && !Buffer.from(hint, 'base64url').toString('latin1').includes('guest'));
t('invite key names the guest invitee', inviteeOfHint(SECRET, 's1', hint, inv) === 'guest@example.com');
t('another session, a producer, a forged key: nothing', inviteeOfHint(SECRET, 's2', hint, inv) === null && inviteeOfHint(SECRET, 's1', inviteHintOf(SECRET, 's1', 'pro@example.com'), inv) === null && inviteeOfHint(SECRET, 's1', 'A'.repeat(22), inv) === null && inviteeOfHint(SECRET, 's1', undefined, inv) === null);

// Embed sites and frame-ancestors
t('site forms', domainSource('Example.com') === 'https://example.com' && domainSource('https://blog.example.com/path') === 'https://blog.example.com' && domainSource('*.example.com') === 'https://*.example.com');
t('not sites refused', domainSource("evil.com; script-src 'unsafe-inline'") === null && domainSource('javascript:alert(1)') === null && domainSource('*') === null && domainSource("'none'") === null);
t('localhost only in dev', domainSource('localhost:3000') === null && domainSource('localhost:3000', true) === 'http://localhost:3000');
const cleaned = cleanDomains('a.com, b.com a.com bad_site');
t('list cleaned, deduped, bad ones reported', cleaned.sources.join(' ') === 'https://a.com https://b.com' && cleaned.dropped.join() === 'bad_site');
t('open embed: any site', frameAncestors({ exists: true, enabled: true, domains: [], self: 'https://app.cue.test' }) === '*');
t('listed: self, app and the sites only', frameAncestors({ exists: true, enabled: true, domains: ['https://a.com'], self: 'https://app.cue.test' }) === "'self' https://app.cue.test https://a.com");
t('off or missing: none', frameAncestors({ exists: true, enabled: false, domains: [], self: 'x' }) === "'none'" && frameAncestors({ exists: false, enabled: true, domains: [], self: 'x' }) === "'none'");
t('registration embeds never play; tickets lock public', !embedPlays({ access: 'registration', ticketsOn: false }) && embedPlays({ access: 'public', ticketsOn: false }) && !embedPlays({ access: 'public', ticketsOn: true }));
t('viewer names cleaned with a default', viewerName('  <b>Sam</b>  ', 1) === 'b Sam /b' && viewerName('', 7) === 'Viewer 007');

// End card
const args = endCardArgs({ canvas: { w: 1920, h: 1080 }, fps: 30, outPath: '/tmp/x.mp4', site: 'app.cue.test', font: null });
t('end card: 2 s of frames at the canvas size', endCardFrames(30) === 60 && args.includes('color=c=white:s=1920x1080:r=30') && args[args.indexOf('-frames:v') + 1] === '60');
t('end card: the words, the lime bar, no sound', args.some((a) => a.includes("text='Made with Cue'") && a.includes('0xC7F000')) && args.includes('-an'));
t('end card: same encoder family as chunks (timescale for the copy join)', args.includes('libx264') && args.includes('15360'));
const prores = endCardArgs({ canvas: { w: 1280, h: 720 }, fps: 25, encoder: { crf: 0, preset: 'veryfast', codec: 'prores', quality: 'standard' }, outPath: '/tmp/x.mov', site: 's', font: '/f.ttf' });
t('end card: ProRes in MOV with the font file', prores.includes('prores_ks') && prores.includes('mov') && prores.some((a) => a.includes("fontfile='/f.ttf'")));
t('drawtext escaping', drawtextEscape("a:b'c%") === 'a\\:b’c\\%');
t('padding goes to the whole length', padAudioArgs('in.m4a', 'out.m4a', 12.5).some((a) => a === 'apad=whole_dur=12.500000'));
t('site of the app address', siteOf('https://app.cue.test/x') === 'app.cue.test');

// Podcast episode badge line
const show: FeedShow = { title: 'S', author: 'A', description: 'D', language: 'en', explicit: false, category: 'Technology', type: 'episodic', guid: 'g', locked: false, feedUrl: 'https://x.test/feed.xml', updatedAt: new Date(0) };
const ep = { guid: 'e1', title: 'Ep & 1', notes: '', publishedAt: new Date(0), enclosureUrl: 'https://x.test/e.mp3', type: 'audio/mpeg', sizeBytes: 1, durationSec: 1, transcripts: [] };
const withBadge = buildFeed(show, [{ ...ep, madeWith: 'https://app.cue.test/made-with-cue?ref=abcd2345&via=badge' }]);
t('episode notes end with Made with Cue (escaped)', withBadge.includes('Made with &lt;a href=&quot;https://app.cue.test/made-with-cue?ref=abcd2345&amp;amp;via=badge&quot;&gt;Cue&lt;/a&gt;'));
t('no badge line when the host turned it off', !buildFeed(show, [ep]).includes('Made with'));

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
