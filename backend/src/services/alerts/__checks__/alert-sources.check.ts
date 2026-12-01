// Standalone check for the alert source rules (services/alerts/sources/): mapping, repeats, Ko-fi, quota, runner.
//
//   run (from backend/):  npx tsx src/services/alerts/__checks__/alert-sources.check.ts
//
// Pure, no network or database. Asserts: each platform's payload becomes the right alert (Twitch follow,
// sub, gift, resub, cheer, raid; a gift recipient is not a second alert; Streamlabs donation, bits,
// superchat in micros; StreamElements tip, gifted sub; YouTube Super Chat, Super Sticker, member,
// milestone, gifting); repeats are dropped by platform id and across sources for 20 s, not after;
// Ko-fi's form body is parsed, its token compared, a private supporter stays "Someone" without a
// message, a shop order and a membership map; the YouTube budget keeps the alerts' slice and the
// uploads' reserve; the runner starts, re-reads, delivers webhooks only to live sessions, marks a
// refused token and stops everything.

import { AlertDeduper, SAME_EVENT_MS } from '../sources/dedupe';
import { mapTwitchEvent, twitchSubscriptions } from '../sources/twitchEventSub';
import { mapStreamlabsEvent, streamlabsUrl } from '../sources/streamlabs';
import { channelOfJwt, mapStreamElementsActivity } from '../sources/streamelements';
import { mapYouTubeChat } from '../sources/youtubeLiveChat';
import { isHookId, isKofiToken, kofiTokenMatches, mapKofi, newHookId, parseKofiBody } from '../sources/kofi';
import { budgetAllows, nextPollMs } from '../sources/youtubeBudget';
import { backoffMs } from '../sources/common';
import { AlertSourceRunner, type RunnableSource } from '../sources/runner';
import { TWITCH_SCOPES } from '../sources/twitchAuth';
import { authUrl, grants, scopesFor } from '../../social/oauth';
import type { AlertSourceAdapter, AlertSourceContext, PlatformSource, RawAlert } from '../sources';

let failed = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${!ok && extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}\n`);
};
const flush = () => new Promise<void>((r) => setImmediate(r));

// Twitch
t('twitch follow', JSON.stringify(mapTwitchEvent('channel.follow', { user_name: 'Ana' })) === JSON.stringify({ kind: 'follow', name: 'Ana' }));
t('twitch sub', mapTwitchEvent('channel.subscribe', { user_name: 'Bo', is_gift: false })?.kind === 'subscribe');
t('twitch gifted recipient is not its own alert', mapTwitchEvent('channel.subscribe', { user_name: 'Bo', is_gift: true }) === null);
const gift = mapTwitchEvent('channel.subscription.gift', { user_name: 'Cy', total: 5 });
t('twitch gift: giver, total', gift?.name === 'Cy' && gift.amount === 5 && gift.message === 'Gifted 5 subs');
t('twitch anonymous gift', mapTwitchEvent('channel.subscription.gift', { is_anonymous: true, total: 1 })?.name === 'Anonymous');
const resub = mapTwitchEvent('channel.subscription.message', { user_name: 'Di', cumulative_months: 14, message: { text: 'hi' } });
t('twitch resub months and message', resub?.amount === 14 && resub.message === 'hi');
const cheer = mapTwitchEvent('channel.cheer', { user_name: 'Ed', bits: 500, message: '' });
t('twitch cheer is a tip in bits', cheer?.kind === 'tip' && cheer.amount === 500 && cheer.message === '500 bits');
const raid = mapTwitchEvent('channel.raid', { from_broadcaster_user_name: 'Fay', viewers: 42 });
t('twitch raid', raid?.kind === 'raid' && raid.name === 'Fay' && raid.amount === 42);
t('twitch unknown type ignored', mapTwitchEvent('channel.update', {}) === null);
const subs = twitchSubscriptions('123');
t('twitch: six subscriptions, follow v2 with moderator', subs.length === 6 && subs[0].version === '2' && subs[0].condition.moderator_user_id === '123');
t('twitch: raid is "to" the broadcaster', subs.find((s) => s.type === 'channel.raid')?.condition.to_broadcaster_user_id === '123');
// Twitch alerts are a purpose of the shared Twitch connect (one app, one redirect: /api/social/oauth/twitch/callback).
const LIVE = ['channel:read:stream_key', 'channel:manage:broadcast'];
const twCreds = { clientId: 'cid', clientSecret: 's', audited: true };
const alertsUrl = new URL(authUrl('twitch', { creds: twCreds, redirectUri: 'https://api.test/api/social/oauth/twitch/callback', state: 'st', scopes: scopesFor('twitch', ['alerts']) }));
t('twitch alerts connect: least scopes, state, forced consent', alertsUrl.searchParams.get('scope') === TWITCH_SCOPES.join(' ') && alertsUrl.searchParams.get('state') === 'st' && alertsUrl.searchParams.get('force_verify') === 'true');
t('twitch alerts connect: the shared social callback', alertsUrl.searchParams.get('redirect_uri') === 'https://api.test/api/social/oauth/twitch/callback');
t('twitch auth url carries no secret', !alertsUrl.toString().includes('clientSecret') && !alertsUrl.searchParams.has('client_secret'));
// One Twitch connect serves live and alerts, each with its own consent.
t('twitch: going live alone does not ask for alert scopes', !scopesFor('twitch', ['live']).some((s) => TWITCH_SCOPES.includes(s)));
t('twitch: alerts alone do not ask for the stream key', !scopesFor('twitch', ['alerts']).some((s) => LIVE.includes(s)));
const both = scopesFor('twitch', ['live', 'alerts']);
t('twitch: one connect can ask for live and alerts together', [...LIVE, ...TWITCH_SCOPES].every((s) => both.includes(s)));
t('twitch: a live-only token does not grant alerts', grants('twitch', LIVE, 'live') && !grants('twitch', LIVE, 'alerts'));
t('twitch: an alerts-only token does not grant live', grants('twitch', TWITCH_SCOPES, 'alerts') && !grants('twitch', TWITCH_SCOPES, 'live'));
t('twitch: one token with both grants both', grants('twitch', both, 'live') && grants('twitch', both, 'alerts'));

// Streamlabs
const sl = mapStreamlabsEvent({ type: 'donation', message: [{ name: 'Gus', amount: '12.5', currency: 'EUR', message: 'gg', _id: 'd1' }] });
t('streamlabs donation', sl.length === 1 && sl[0].kind === 'tip' && sl[0].amount === 12.5 && sl[0].currency === 'EUR' && sl[0].eventId === 'd1');
t('streamlabs bits', mapStreamlabsEvent({ type: 'bits', message: [{ name: 'Hal', amount: 100 }] })[0]?.message === '100 bits');
t('streamlabs superchat micros', mapStreamlabsEvent({ type: 'superchat', message: [{ name: 'Ivy', amount: 5_000_000, currency: 'USD', comment: 'yo' }] })[0]?.amount === 5);
t('streamlabs unknown ignored', mapStreamlabsEvent({ type: 'merch', message: [{ name: 'x' }] }).length === 0);
t('streamlabs url: token encoded, EIO 3 websocket', streamlabsUrl('a b', 'wss://x/') === 'wss://x/?token=a%20b&EIO=3&transport=websocket');

// StreamElements
const jwt = (payload: unknown) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
t('streamelements channel from jwt', channelOfJwt(jwt({ channel: 'abc123def' })) === 'abc123def');
t('streamelements bad jwt', channelOfJwt('nope') === '' && channelOfJwt(jwt({ channel: '../x' })) === '');
const se = mapStreamElementsActivity({ _id: 'a1', type: 'tip', data: { username: 'Jo', amount: 3, currency: 'GBP', message: 'ta' } });
t('streamelements tip', se?.kind === 'tip' && se.amount === 3 && se.eventId === 'a1');
const seGift = mapStreamElementsActivity({ type: 'subscriber', data: { username: 'Kim', gifted: true, sender: 'Lee' } });
t('streamelements gifted sub credits the giver', seGift?.name === 'Lee' && seGift.message === 'Gifted a sub to Kim');

// YouTube
const yt = (type: string, details: Record<string, unknown>) => ({ id: `m-${type}`, snippet: { type, publishedAt: '2026-11-27T10:00:00Z', ...details }, authorDetails: { displayName: 'May' } });
const sc = mapYouTubeChat(yt('superChatEvent', { superChatDetails: { amountMicros: '2500000', currency: 'CAD', userComment: 'love it' } }));
t('youtube super chat in currency units', sc?.kind === 'tip' && sc.amount === 2.5 && sc.currency === 'CAD' && sc.message === 'love it' && sc.eventId === 'm-superChatEvent');
t('youtube super sticker', mapYouTubeChat(yt('superStickerEvent', { superStickerDetails: { amountMicros: 1_000_000, currency: 'USD' } }))?.amount === 1);
t('youtube new member', mapYouTubeChat(yt('newSponsorEvent', { newSponsorDetails: { memberLevelName: 'Gold' } }))?.message === 'Joined as Gold');
t('youtube milestone months', mapYouTubeChat(yt('memberMilestoneChatEvent', { memberMilestoneChatDetails: { memberMonth: 6 } }))?.amount === 6);
t('youtube gifting', mapYouTubeChat(yt('membershipGiftingEvent', { membershipGiftingDetails: { giftMembershipsCount: 10 } }))?.message === 'Gifted 10 memberships');
t('youtube plain chat ignored', mapYouTubeChat(yt('textMessageEvent', {})) === null);

// Repeats
const d = new AlertDeduper();
const ev = { platform: 'twitch', kind: 'follow', name: 'Ana', eventId: 'm1' };
t('first event passes', !d.isDuplicate('s1', ev, 0));
t('same platform id dropped (Twitch resend)', d.isDuplicate('s1', { ...ev, name: 'Different' }, 30_000));
t('same follow from Streamlabs dropped', d.isDuplicate('s1', { platform: 'streamlabs', kind: 'follow', name: 'ana ' }, 1000));
t('same follow after 20 s passes', !d.isDuplicate('s1', { platform: 'streamlabs', kind: 'follow', name: 'Ana' }, SAME_EVENT_MS + 1));
t('another session is separate', !d.isDuplicate('s2', ev, 0));
t('a sub and a tip by one person both pass', !d.isDuplicate('s3', { platform: 'x', kind: 'tip', name: 'Bo', amount: 5 }, 0) && !d.isDuplicate('s3', { platform: 'x', kind: 'subscribe', name: 'Bo', amount: 1 }, 0));
d.forget('s1');
t('forget clears the session', !d.isDuplicate('s1', ev, 1));
const flood = new AlertDeduper();
for (let i = 0; i < 5000; i++) flood.isDuplicate('f', { platform: 'x', kind: 'follow', name: `n${i}` }, 0);
t('a flood stays bounded', ((flood as unknown as { seen: Map<string, Map<string, number>> }).seen.get('f')?.size ?? 0) <= 2001);

// Ko-fi
const kofiData = { verification_token: 'aaaa-bbbb-cccc', type: 'Donation', from_name: 'Ned', amount: '3.00', currency: 'USD', message: 'coffee!', is_public: true, kofi_transaction_id: 'tx1' };
const parsed = parseKofiBody({ data: JSON.stringify(kofiData) });
t('kofi form body parsed', parsed?.token === 'aaaa-bbbb-cccc' && parsed.data.type === 'Donation');
t('kofi junk body refused', parseKofiBody({ data: 'not json' }) === null && parseKofiBody({}) === null);
t('kofi token matches in constant time', kofiTokenMatches('aaaa-bbbb-cccc', ' aaaa-bbbb-cccc') && !kofiTokenMatches('aaaa-bbbb-cccc', 'aaaa-bbbb-cccd') && !kofiTokenMatches('', ''));
const k = mapKofi(parsed?.data ?? {});
t('kofi donation is a tip', k?.kind === 'tip' && k.amount === 3 && k.name === 'Ned' && k.message === 'coffee!' && k.eventId === 'tx1');
const priv = mapKofi({ ...kofiData, is_public: false });
t('kofi private supporter: Someone, no message', priv?.name === 'Someone' && priv.message === undefined);
t('kofi shop order', mapKofi({ ...kofiData, type: 'Shop Order', message: '' })?.message === 'Bought from the shop');
const member = mapKofi({ ...kofiData, type: 'Subscription', message: '', is_first_subscription_payment: true, tier_name: 'Gold' });
t('kofi membership', member?.kind === 'subscribe' && member.message === 'Became a member (Gold)');
t('kofi unknown type ignored', mapKofi({ ...kofiData, type: 'Refund' }) === null);
t('kofi hook ids: 128 bits hex', isHookId(newHookId()) && !isHookId('../x') && newHookId() !== newHookId());
t('kofi token shape', isKofiToken('4f1e2d3c-aaaa-bbbb-cccc-0123456789ab') && !isKofiToken('x') && !isKofiToken('<script>'));

// YouTube budget and pace
const b = { projectUsed: 0, alertsUsed: 0, projectLimit: 10_000, alertsLimit: 3000, reserve: 1660, cost: 5 };
t('budget: fresh day allows', budgetAllows(b));
t('budget: alerts slice spent', !budgetAllows({ ...b, alertsUsed: 2998 }));
t('budget: last upload kept', !budgetAllows({ ...b, projectUsed: 10_000 - 1660 - 4 }));
t('pace: YouTube interval wins over the floor', nextPollMs(45_000, 30_000, 0) === 45_000 && nextPollMs(undefined, 30_000, 0) === 30_000);
t('pace: doubles after ten quiet reads', nextPollMs(1000, 30_000, 10) === 60_000);
t('backoff 1 s, 2 s ... capped at 60 s', backoffMs(0) === 1000 && backoffMs(1) === 2000 && backoffMs(20) === 60_000);

// Runner
async function runnerChecks(): Promise<void> {
  let wanted: RunnableSource[] = [{ id: 'c-tw', platform: 'twitch' }, { id: 'c-kofi', platform: 'kofi' }];
  const ingested: Array<{ s: string; p: PlatformSource; raw: RawAlert }> = [];
  const refused: string[] = [];
  const forgotten: string[] = [];
  const ctxs: AlertSourceContext[] = [];
  const fake: AlertSourceAdapter = {
    platform: 'twitch',
    connect: (ctx) => new Promise<void>((resolve) => { ctxs.push(ctx); ctx.status({ state: 'listening' }); ctx.signal.addEventListener('abort', () => resolve()); }),
  };
  const r = new AlertSourceRunner({
    sources: async () => wanted,
    adapter: (p) => (p === 'twitch' ? fake : null),
    webhook: (p) => p === 'kofi',
    ingest: (s, p, raw) => { ingested.push({ s, p, raw }); return 'queued'; },
    forget: (s) => forgotten.push(s),
    changed: () => undefined,
    refused: async (id) => { refused.push(id); },
  });
  await r.start('s1', 'host');
  t('runner: twitch adapter started once', ctxs.length === 1 && ctxs[0].accountId === 'c-tw');
  t('runner: ko-fi listening without an adapter', r.statusOf('s1').kofi?.state === 'listening' && r.statusOf('s1').twitch?.state === 'listening');
  ctxs[0].emit({ kind: 'follow', name: 'Ana' });
  t('runner: adapter events reach the line', ingested.length === 1 && ingested[0].s === 's1' && ingested[0].p === 'twitch');
  t('runner: webhook reaches live sessions only', r.deliver('host', 'kofi', { kind: 'tip', name: 'Ned' }).length === 1 && r.deliver('other', 'kofi', { kind: 'tip', name: 'x' }).length === 0);
  await r.start('s1', 'host');
  t('runner: starting again does not double the adapter', ctxs.length === 1);
  wanted = [{ id: 'c-kofi', platform: 'kofi' }];
  await r.refreshHost('host');
  t('runner: a switched-off source stops', ctxs[0].signal.aborted && r.statusOf('s1').twitch === undefined);
  wanted = [{ id: 'c-tw2', platform: 'twitch' }];
  await r.refreshHost('host');
  t('runner: a reconnected source starts again', ctxs.length === 2 && ctxs[1].accountId === 'c-tw2');
  ctxs[1].status({ state: 'reconnect', note: 'gone' });
  await flush();
  t('runner: a refused token marks the connection', refused[0] === 'c-tw2');
  r.stop('s1');
  t('runner: stop aborts and forgets repeats', ctxs[1].signal.aborted && forgotten[0] === 's1' && !r.isRunning('s1'));
  t('runner: no delivery after the stream ended', r.deliver('host', 'kofi', { kind: 'tip', name: 'z' }).length === 0);
  ctxs[1].emit({ kind: 'follow', name: 'late' });
  t('runner: an aborted adapter emits nothing', ingested.length === 2);
}

void runnerChecks().then(() => {
  process.stdout.write(`\n${failed ? `${failed} failed` : 'all passed'}\n`);
  process.exit(failed ? 1 : 0);
});
