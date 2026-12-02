import type { Http } from '../../social/types';
import { googleReason } from '../../social/youtubeApi';
import type { AlertSourceAdapter, AlertSourceContext, RawAlert } from '../sources';
import { num, rec, SourceAuthError, sleep, str, type Timers } from './common';
import { nextPollMs, YT_ALERT_UNITS, type BudgetVerdict } from './youtubeBudget';

/**
 * YouTube alerts (Super Chats, Super Stickers, new members, member
 * milestones, gifted memberships) from the live chat of the host's own
 * active broadcast, read through their connected YouTube channel
 * (Settings > Publishing accounts; youtube.readonly is enough). Cue looks for
 * the active broadcast once a minute (1 unit) until YouTube shows one, then
 * reads its chat at YouTube's own pace, never faster than the configured
 * floor (5 units a read), skipping chat older than the moment it started so
 * an old Super Chat is never replayed. Every call is checked against the
 * alerts' slice of the daily quota first (youtubeBudget.ts).
 * Polling liveChatMessages.list, not the gRPC streamList: plain REST, and
 * the quota is held by the budget; streamList can replace the read later.
 * OWNER-CONFIRM: field names per developers.google.com/youtube/v3/live/docs
 * (liveBroadcasts.list, liveChatMessages.list) on 2026-11-27.
 */

export const YT_LIVE_API = 'https://www.googleapis.com/youtube/v3';
const FIND_EVERY_MS = 60_000;

export interface YouTubeChatDeps {
  http: Http;
  timers: Timers;
  /** A working access token for the host's connected channel; `force` refreshes. Throws SourceAuthError when it is gone. */
  token: (accountId: string, force?: boolean) => Promise<string>;
  /** May a call costing `units` go out now (alerts' slice and the project's day). */
  canSpend: (units: number) => Promise<BudgetVerdict>;
  spend: (units: number) => Promise<void>;
  /** YouTube answered quotaExceeded: the project's day is spent. */
  exhausted: () => Promise<void>;
  /** Shortest wait between two reads, ms. */
  floorMs: number;
}

/** One live chat message into a raw alert; null for ordinary chat. */
export function mapYouTubeChat(item: unknown): RawAlert | null {
  const it = rec(item);
  const sn = rec(it.snippet);
  const name = str(rec(it.authorDetails).displayName);
  const eventId = str(it.id) || undefined;
  const micros = (v: unknown): number | undefined => { const n = num(v); return n === undefined ? undefined : n / 1_000_000; };
  switch (str(sn.type)) {
    case 'superChatEvent': {
      const d = rec(sn.superChatDetails);
      return { kind: 'tip', name, amount: micros(d.amountMicros), currency: str(d.currency) || undefined, message: str(d.userComment) || undefined, eventId };
    }
    case 'superStickerEvent': {
      const d = rec(sn.superStickerDetails);
      return { kind: 'tip', name, amount: micros(d.amountMicros), currency: str(d.currency) || undefined, message: 'Sent a Super Sticker', eventId };
    }
    case 'newSponsorEvent': {
      const d = rec(sn.newSponsorDetails);
      const level = str(d.memberLevelName);
      return { kind: 'subscribe', name, amount: 1, message: d.isUpgrade === true ? `Upgraded to ${level || 'a new level'}` : level ? `Joined as ${level}` : 'New member', eventId };
    }
    case 'memberMilestoneChatEvent': {
      const d = rec(sn.memberMilestoneChatDetails);
      return { kind: 'subscribe', name, amount: num(d.memberMonth) ?? 1, message: str(d.userComment) || undefined, eventId };
    }
    case 'membershipGiftingEvent': {
      const total = num(rec(sn.membershipGiftingDetails).giftMembershipsCount) ?? 1;
      return { kind: 'subscribe', name, amount: total, message: `Gifted ${total} membership${total === 1 ? '' : 's'}`, eventId };
    }
    default: return null;
  }
}

type CallResult = { ok: true; body: Record<string, unknown> } | { ok: false; why: 'quota' | 'gone' | 'auth' | 'later' };

/** One budgeted GET with a refresh on 401. */
async function ytGet(deps: YouTubeChatDeps, accountId: string, url: string, units: number): Promise<CallResult> {
  const verdict = await deps.canSpend(units);
  if (!verdict.ok) return { ok: false, why: 'quota' };
  const send = async (force: boolean) => deps.http(url, { headers: { authorization: `Bearer ${await deps.token(accountId, force)}` } });
  let res: Response;
  try {
    res = await send(false);
    await deps.spend(units);
    if (res.status === 401) { res = await send(true); await deps.spend(units); }
  } catch (error) {
    if (error instanceof SourceAuthError) throw error;
    return { ok: false, why: 'later' };
  }
  const body = rec(await res.json().catch(() => null));
  if (res.status === 200) return { ok: true, body };
  const { reason } = googleReason(body);
  if (res.status === 401) return { ok: false, why: 'auth' };
  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') { await deps.exhausted(); return { ok: false, why: 'quota' }; }
  if (res.status === 404 || reason === 'liveChatEnded' || reason === 'liveChatNotFound' || reason === 'liveChatDisabled') return { ok: false, why: 'gone' };
  return { ok: false, why: 'later' };
}

const authNote = 'YouTube no longer lets Cue read your live chat. Reconnect your channel in Settings > Publishing accounts.';
const quotaNote = 'Paused to save YouTube quota. Alerts start again after midnight Pacific time.';

/** The live chat id of the host's active broadcast, or '' when none is live yet. */
async function findChat(ctx: AlertSourceContext, deps: YouTubeChatDeps): Promise<string | CallResult> {
  const url = `${YT_LIVE_API}/liveBroadcasts?part=snippet&broadcastStatus=active&broadcastType=all&maxResults=5`;
  const r = await ytGet(deps, ctx.accountId ?? '', url, YT_ALERT_UNITS.broadcasts);
  if (!r.ok) return r;
  const items = Array.isArray(r.body.items) ? r.body.items : [];
  for (const b of items) {
    const chat = str(rec(rec(b).snippet).liveChatId);
    if (chat) return chat;
  }
  return '';
}

/** Reads one chat until it ends or the run stops; returns why it stopped. */
async function readChat(ctx: AlertSourceContext, deps: YouTubeChatDeps, chatId: string, since: number): Promise<'gone' | 'quota' | 'auth' | 'stopped'> {
  let page = '';
  let quiet = 0;
  let lateTries = 0;
  ctx.status({ state: 'listening' });
  while (!ctx.signal.aborted) {
    const q = new URLSearchParams({ liveChatId: chatId, part: 'snippet,authorDetails', maxResults: '2000', ...(page ? { pageToken: page } : {}) });
    const r = await ytGet(deps, ctx.accountId ?? '', `${YT_LIVE_API}/liveChat/messages?${q.toString()}`, YT_ALERT_UNITS.chatRead);
    if (!r.ok && r.why !== 'later') return r.why;
    if (!r.ok) {
      ctx.status({ state: 'retrying' });
      await sleep(Math.min(60_000, deps.floorMs * 2 ** Math.min(++lateTries, 3)), ctx.signal, deps.timers);
      continue;
    }
    if (lateTries) { lateTries = 0; ctx.status({ state: 'listening' }); }
    page = str(r.body.nextPageToken);
    let found = 0;
    for (const item of Array.isArray(r.body.items) ? r.body.items : []) {
      const at = Date.parse(str(rec(rec(item).snippet).publishedAt));
      if (Number.isFinite(at) && at < since) continue;
      if (str(rec(rec(item).snippet).type) === 'chatEndedEvent') return 'gone';
      const raw = mapYouTubeChat(item);
      if (raw) { found++; ctx.emit(raw); }
    }
    quiet = found ? 0 : quiet + 1;
    await sleep(nextPollMs(num(r.body.pollingIntervalMillis), deps.floorMs, quiet), ctx.signal, deps.timers);
  }
  return 'stopped';
}

export function youtubeChatAdapter(deps: YouTubeChatDeps): AlertSourceAdapter {
  return {
    platform: 'youtube',
    async connect(ctx) {
      const since = deps.timers.now();
      ctx.status({ state: 'connecting' });
      try {
        while (!ctx.signal.aborted) {
          const found = await findChat(ctx, deps);
          let ending: 'gone' | 'quota' | 'auth' | 'stopped' | 'later' = 'later';
          if (typeof found === 'string' && found) ending = await readChat(ctx, deps, found, since);
          else if (typeof found !== 'string' && !found.ok) ending = found.why;
          if (ending === 'stopped') return;
          if (ending === 'auth') { ctx.status({ state: 'reconnect', note: authNote }); return; }
          if (ending === 'quota') {
            ctx.status({ state: 'paused-quota', note: quotaNote });
            const verdict = await deps.canSpend(YT_ALERT_UNITS.broadcasts);
            await sleep(verdict.ok ? FIND_EVERY_MS : Math.max(FIND_EVERY_MS, verdict.resumeAt.getTime() - deps.timers.now()), ctx.signal, deps.timers);
            continue;
          }
          ctx.status({ state: 'idle', note: 'Waiting for your YouTube stream to start.' });
          await sleep(FIND_EVERY_MS, ctx.signal, deps.timers);
        }
      } catch (error) {
        if (error instanceof SourceAuthError) { ctx.status({ state: 'reconnect', note: error.message || authNote }); return; }
        throw error;
      }
    },
  };
}
