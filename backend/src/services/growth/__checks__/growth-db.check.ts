/**
 * Growth loops and the embed against a real Mongo (gap-growth-loops, stream-embed-player-chat):
 *  - a visit sets the signed first-touch cookie once and counts once; a later link keeps the first;
 *    the code's own owner never sets it;
 *  - a sign-up with the cookie is credited; same company domain is refused and never counts;
 *  - a paid invoice converts a referral; one paid with the referrer's card is refused; a refund
 *    refuses a converted one; the referrals page counts only fair rows; no reward while none is set;
 *  - the badge: Free cannot turn it off, a paid plan can, and the badge decision follows;
 *  - the guest pre-fill: own name, the invited address, the host's code, only for crew guests;
 *  - the embed: registration by default (no viewer, a register link, frame open to any site),
 *    public plays and its viewer's watch link works, tickets refuse public, switching back to
 *    registration shuts the viewer's link, listed sites become frame-ancestors, bad sites refused;
 *  - account deletion leaves no growth row.
 *
 *   run:   npx tsx src/services/growth/__checks__/growth-db.check.ts
 *   needs: a local mongod (a database of its own, utils/__checks__/checkDb). Stripe is a fake fetch.
 */
import dotenv from 'dotenv';
dotenv.config();
process.env.STRIPE_SECRET_KEY = 'sk_test_check';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_check';
process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_check';
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
const t = (name: string, ok: boolean, detail: unknown = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok ? '' : `  ${JSON.stringify(detail)}`}\n`);
};

interface Jar { cookies: Record<string, string> }
function http(o: { jar?: Jar; userId?: string; body?: unknown; params?: Record<string, string>; query?: Record<string, string> } = {}) {
  const jar = o.jar ?? { cookies: {} };
  const out: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
  const res = {
    status(c: number) { out.status = c; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; }, setHeader() { return res; },
    cookie(name: string, value: string) { jar.cookies[name] = value; return res; }, clearCookie(name: string) { delete jar.cookies[name]; return res; },
  };
  const req = { user: o.userId ? { userId: o.userId } : undefined, cookies: { ...jar.cookies }, body: o.body ?? {}, params: o.params ?? {}, query: o.query ?? {}, headers: {} };
  return { req: req as unknown as Request, res: res as unknown as Response, out, jar };
}

// Fake Stripe: charges name their card fingerprint by id.
const CARDS: Record<string, string> = { ch_alice: 'fp_shared', ch_bob: 'fp_shared', ch_dan: 'fp_dan' };
let stripeDown = 0;
globalThis.fetch = (async (url: string | URL) => {
  const id = String(url).split('/v1/charges/')[1]?.split('?')[0] ?? '';
  if (id === 'ch_down') { stripeDown++; return new Response(JSON.stringify({ error: { message: 'down' } }), { status: 503, headers: { 'Content-Type': 'application/json' } }); }
  if (id === 'ch_link') return new Response(JSON.stringify({ id, payment_method_details: { type: 'link', link: {} } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  return new Response(JSON.stringify({ id, payment_method_details: { card: { fingerprint: CARDS[id] ?? 'fp_other' } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

async function main(): Promise<void> {
  await openCheckDb('growth');
  const User = (await import('../../../models/User')).default;
  const Referral = (await import('../../../models/Referral')).default;
  const GrowthProfile = (await import('../../../models/GrowthProfile')).default;
  const SessionEmbed = (await import('../../../models/SessionEmbed')).default;
  const Session = (await import('../../../models/Session')).default;
  const Webinar = (await import('../../../models/Webinar')).default;
  const { Project } = await import('../../../models/Project');
  const attribution = await import('../attribution');
  const profile = await import('../profile');
  const conversion = await import('../conversion');
  const growth = await import('../../../controllers/growthController');
  const embed = await import('../../../controllers/embedController');
  const { openByToken } = await import('../../webinarWatch');
  const { guestPrefill, rememberGuestContact, invitedAddress } = await import('../guestContact');
  const { forgetGrowthOf } = await import('../privacy');
  const { inviteHintOf } = await import('../../../utils/growthRules');

  const mk = (name: string, email: string, extra: Record<string, unknown> = {}) => User.create({ name, email, password: 'Passw0rd!x', provider: 'local', emailVerified: true, ...extra });
  const alice = await mk('Alice', 'alice@acme.io', { billing: { customerId: 'cus_alice' } });
  const aliceId = String(alice._id);
  const code = (await profile.profileOf(aliceId)).code as string;
  t('a code is made once and kept', (await profile.profileOf(aliceId)).code === code);

  // Visits: first touch, counted once, never for yourself.
  const jar: Jar = { cookies: {} };
  let h = http({ jar }); t('visit sets the cookie', (await attribution.noteVisit(h.req, h.res, code, 'badge')) === 'set' && Boolean(jar.cookies.cue_ref));
  const first = jar.cookies.cue_ref;
  h = http({ jar }); t('a second visit keeps it', (await attribution.noteVisit(h.req, h.res, code, 'link')) === 'keep' && jar.cookies.cue_ref === first);
  const selfJar: Jar = { cookies: {} };
  h = http({ jar: selfJar, userId: aliceId }); t('own link never sets', (await attribution.noteVisit(h.req, h.res, code, 'link')) === 'self' && !selfJar.cookies.cue_ref);
  h = http({ jar: { cookies: {} } }); t('unknown code sets nothing', (await attribution.noteVisit(h.req, h.res, 'zzzzzzzz', 'link')) === 'unknown-code');
  t('invited counted once', (await GrowthProfile.findOne({ userId: alice._id }))?.visits === 1);

  // Sign-ups.
  const bob = await mk('Bob', 'bob@gmail.com', { billing: { customerId: 'cus_bob' } });
  h = http({ jar }); t('sign-up credited (badge)', (await attribution.attributeSignup(h.req, h.res, bob)) === 'badge' && !jar.cookies.cue_ref);
  const carol = await mk('Carol', 'carol@acme.io');
  const jar2: Jar = { cookies: {} };
  h = http({ jar: jar2 }); await attribution.noteVisit(h.req, h.res, code, 'link');
  h = http({ jar: jar2 }); t('same company domain is not credited', (await attribution.attributeSignup(h.req, h.res, carol)) === null);
  t('kept as refused with the reason', (await Referral.findOne({ userId: carol._id }))?.reason === 'same-domain');
  const dan = await mk('Dan', 'dan@outlook.com', { billing: { customerId: 'cus_dan' } });
  const jar3: Jar = { cookies: {} };
  h = http({ jar: jar3 }); await attribution.noteVisit(h.req, h.res, code, 'link');
  h = http({ jar: jar3 }); await attribution.attributeSignup(h.req, h.res, dan);

  // Conversions: Alice paid with fp_shared first; Bob pays with the same card, Dan with his own.
  const paid = (id: string, customer: string, charge: string) => conversion.referralSignal({ id, type: 'invoice.paid', created: 1, object: { customer, charge, amount_paid: 900 } });
  // Fails closed: Stripe down (asked twice) or a payment without a fingerprint never converts.
  await paid('evt_x', 'cus_dan', 'ch_down');
  t('payer unreadable: stays signed up, held for review, Stripe asked twice', (await Referral.findOne({ userId: dan._id }))?.status === 'signed-up' && (await Referral.findOne({ userId: dan._id }))?.reason === 'needs-review' && stripeDown === 2);
  await paid('evt_y', 'cus_dan', 'ch_link');
  t('no fingerprint (Link): still not converted', (await Referral.findOne({ userId: dan._id }))?.status === 'signed-up');
  await paid('evt_a', 'cus_alice', 'ch_alice');
  await paid('evt_b', 'cus_bob', 'ch_bob');
  await paid('evt_d', 'cus_dan', 'ch_dan');
  t('same card as the referrer is refused', (await Referral.findOne({ userId: bob._id }))?.reason === 'same-card');
  t('own card converts on the next paid invoice', (await Referral.findOne({ userId: dan._id }))?.status === 'converted' && !(await Referral.findOne({ userId: dan._id }))?.reason);
  const r1 = http({ userId: aliceId }); await growth.getReferrals(r1.req, r1.res);
  const counts = r1.out.body.counts as { invited: number; signedUp: number; converted: number };
  t('page counts fair rows only', counts.signedUp === 1 && counts.converted === 1 && counts.invited >= 1, counts);
  t('reward not set: nothing granted', (await conversion.grantDueRewards(new Date(Date.now() + 60 * 86_400_000))) === 0 && (r1.out.body.reward as { kind: string }).kind === 'none');
  await conversion.referralSignal({ id: 'evt_r', type: 'charge.refunded', created: 2, object: { customer: 'cus_dan' } });
  t('a refund refuses the conversion', (await Referral.findOne({ userId: dan._id }))?.reason === 'refund');

  // Badge.
  t('free shows the badge', (await profile.badgeFor(aliceId)).show);
  const b1 = http({ userId: aliceId, body: { off: true } }); await growth.putBadge(b1.req, b1.res);
  t('free cannot turn it off', b1.out.status === 402 && (await profile.badgeFor(aliceId)).show);
  await User.updateOne({ _id: alice._id }, { $set: { plan: 'pro' }, $unset: { billing: 1 } });
  const b2 = http({ userId: aliceId, body: { off: true } }); await growth.putBadge(b2.req, b2.res);
  t('a paid plan turns it off', b2.out.status === 200 && !(await profile.badgeFor(aliceId)).show);
  t('the badge link carries the code', (await profile.badgeFor(String(dan._id))).href.includes('ref='));

  // Guest pre-fill.
  const show = await Project.create({ userId: alice._id, name: 'Show' });
  const base = { date: new Date(Date.now() + 3 * 86_400_000), startTime: '10:00', endTime: '11:00', timezone: 'UTC', projectId: show._id, name: 'Episode 1' };
  const guest = await User.create({ name: 'Gina Guest', email: 'guest-x@guest.cue.invalid', provider: 'guest', emailVerified: true });
  const session = await Session.create({ ...base, userId: alice._id, invitees: [{ email: 'gina@example.org', role: 'guest' }], crew: [{ userId: guest._id, name: 'Gina Guest', role: 'guest' }] });
  t('invite key only for an invited guest of this session', invitedAddress(session._id, inviteHintOf(profile.growthSecret(), String(session._id), 'gina@example.org'), session.invitees) === 'gina@example.org' && invitedAddress(session._id, inviteHintOf(profile.growthSecret(), String(session._id), 'x@example.org'), session.invitees) === null);
  await rememberGuestContact(guest._id, 'gina@example.org');
  const pre = await guestPrefill(String(guest._id), String(session._id));
  t('pre-fill: name, invited address, host code', pre?.name === 'Gina Guest' && pre.email === 'gina@example.org' && pre.ref === code, pre);
  t('pre-fill only for guests', (await guestPrefill(aliceId, String(session._id))) === null);
  t('no host code for a session they were not on', (await guestPrefill(String(guest._id), new mongoose.Types.ObjectId().toHexString()))?.ref === null);

  // Embed.
  const w = await Webinar.create({ userId: alice._id, sessionId: session._id });
  const e1 = http({ userId: aliceId, params: { sessionId: String(session._id) }, body: {} }); await embed.putEmbedSettings(e1.req, e1.res);
  const made = e1.out.body.embed as { embedId: string; access: string };
  t('embed made, registration by default', e1.out.status === 200 && made.access === 'registration');
  const other = http({ userId: String(dan._id), params: { sessionId: String(session._id) } }); await embed.getEmbedSettings(other.req, other.res);
  t('another account cannot see it', other.out.status === 404);
  const v1 = http({ params: { embedId: made.embedId } }); await embed.getEmbed(v1.req, v1.res);
  const view = v1.out.body.embed as { plays: boolean; registerUrl: string | null; audience: unknown };
  t('registration embed: no play, register link, nothing to stream', !view.plays && Boolean(view.registerUrl?.includes(`/register/${w.publicId}`)) && view.audience === null);
  const v2 = http({ params: { embedId: made.embedId } }); await embed.postViewer(v2.req, v2.res);
  t('registration embed hands out no viewer', v2.out.status === 403 && !('token' in v2.out.body));
  const f1 = http({ params: { embedId: made.embedId } }); await embed.getFrame(f1.req, f1.res);
  t('frame open to any site by default', f1.out.body.ancestors === '*');
  const p1 = http({ userId: aliceId, params: { sessionId: String(session._id) }, body: { access: 'public', domains: ['blog.example.com'] } }); await embed.putEmbedSettings(p1.req, p1.res);
  t('public with a listed site', p1.out.status === 200 && (p1.out.body.embed as { access: string }).access === 'public');
  const f2 = http({ params: { embedId: made.embedId } }); await embed.getFrame(f2.req, f2.res);
  t('listed site in frame-ancestors', String(f2.out.body.ancestors).includes('https://blog.example.com') && !String(f2.out.body.ancestors).includes('*'));
  const bad = http({ userId: aliceId, params: { sessionId: String(session._id) }, body: { domains: ["x.com; script-src *"] } }); await embed.putEmbedSettings(bad.req, bad.res);
  t('a site that is not a site is refused', bad.out.status === 400);
  const v3 = http({ params: { embedId: made.embedId }, body: { name: 'Pat' } }); await embed.postViewer(v3.req, v3.res);
  const token = String(v3.out.body.token ?? '');
  t('public embed makes a named viewer', v3.out.status === 201 && v3.out.body.name === 'Pat');
  t('viewer link opens the watch routes', (await openByToken(token))?.r.source === 'embed');
  await Webinar.updateOne({ _id: w._id }, { $set: { takedown: { at: new Date() } } });
  const h1 = http({ params: { embedId: made.embedId } }); await embed.getEmbed(h1.req, h1.res);
  const h2 = http({ params: { embedId: made.embedId }, body: { name: 'Sam' } }); await embed.postViewer(h2.req, h2.res);
  t('taken down: the embed card and a new viewer are 410', h1.out.status === 410 && h2.out.status === 410 && !('token' in h2.out.body));
  await Webinar.updateOne({ _id: w._id }, { $unset: { takedown: 1 } });
  const h3 = http({ params: { embedId: made.embedId } }); await embed.getEmbed(h3.req, h3.res);
  t('takedown lifted: the embed card is back', h3.out.status === 200);
  await Webinar.updateOne({ _id: w._id }, { $set: { 'tickets.enabled': true } });
  const p2 = http({ userId: aliceId, params: { sessionId: String(session._id) }, body: { access: 'public' } }); await embed.putEmbedSettings(p2.req, p2.res);
  t('tickets on: public refused', p2.out.status === 400);
  t('tickets on: the viewer link stops', (await openByToken(token)) === null);
  await Webinar.updateOne({ _id: w._id }, { $set: { 'tickets.enabled': false } });
  const p3 = http({ userId: aliceId, params: { sessionId: String(session._id) }, body: { access: 'registration' } }); await embed.putEmbedSettings(p3.req, p3.res);
  t('back to registration: the viewer link stops', (await openByToken(token)) === null);

  // Deletion.
  await forgetGrowthOf(alice._id as mongoose.Types.ObjectId);
  t('account deletion leaves no growth row', !(await GrowthProfile.exists({ userId: alice._id })) && !(await Referral.exists({ referrerId: alice._id })) && !(await SessionEmbed.exists({ userId: alice._id })));

  await closeCheckDb();
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
  process.exit(failed ? 1 : 0);
}

main().catch(async (e: Error) => { process.stdout.write(`FAIL crashed: ${e.stack}\n`); await closeCheckDb().catch(() => undefined); process.exit(1); });
