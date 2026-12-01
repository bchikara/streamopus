import { YT_API } from '../social/youtubeApi';
import { pacificDay, type QuotaStore } from '../social/quota';
import type { Http } from '../social/types';
import { logger } from '../../utils/logger';
import { youtubeHighlight } from './highlights';
import { NO_MOD, type AdapterContext, type AdapterStatus, type ChatAdapter, type IncomingChat, type ModAbility, type ModAction, type ModResult, type StreamChatMessage } from './types';

/**
 * YouTube live chat by polling liveChatMessages.list (YouTube has no push
 * for live chat in the Data API). Every poll spends quota from the same
 * daily budget as uploads (services/social/quota.ts), so:
 * - the wait between polls is YouTube's own pollingIntervalMillis, never
 *   shorter than MIN_POLL_MS;
 * - before each poll the budget is checked; when what is left would eat into
 *   the units kept for uploads (`reserve`), polling pauses with a reason
 *   instead of spending them;
 * - quotaExceeded marks the day spent and pauses.
 * Reading works with the youtube.readonly scope Cue already asks for;
 * replying (liveChatMessages.insert) and moderating (liveChatMessages.delete,
 * liveChatBans.insert: a timeout or a ban of the author's channel) need
 * youtube.force-ssl, which the 'live' and 'moderate' connect purposes ask
 * for; without it those stay off with the reason and an "Allow" link.
 * Paid and member events (Super Chat...) arrive as their own message types
 * and become highlights (highlights.ts).
 * OWNER-CONFIRM: units per developers.google.com/youtube/v3/determine_quota_cost
 * (liveChatMessages delete 50, liveChatBans insert 200) on 2026-12-01.
 */

export const YT_CHAT_UNITS = { list: 5, broadcasts: 1, insert: 50, delete: 50, ban: 200 } as const;
/** YouTube's own default for a timeout. */
export const YT_TIMEOUT_S = 300;
export const MIN_POLL_MS = 3_000;
const MAX_POLL_MS = 30_000;
const RETRY_MS = 15_000;

export interface YoutubeChatDeps {
  http: Http;
  token: () => Promise<string>;
  quota: QuotaStore;
  /** Units per day (YOUTUBE_DAILY_QUOTA). */
  limit: number;
  /** Units kept for uploads: polling stops before using them. */
  reserve: number;
  /** The chat to read; found from the channel's active broadcast when absent. */
  liveChatId?: string;
  canReply?: boolean;
  /** youtube.force-ssl granted: delete, timeout and ban are possible. */
  canModerate?: boolean;
  now?: () => number;
  wait?: (ms: number, run: () => void) => () => void;
}

const REPLY_OFF = 'Replying on YouTube needs chat permission; reconnect YouTube with it in Settings.';
const MOD_OFF = 'Moderating YouTube chat needs permission to manage your live chat.';

const defaultWait = (ms: number, run: () => void): (() => void) => {
  const t = setTimeout(run, ms);
  t.unref?.();
  return () => clearTimeout(t);
};

interface YtItem { id?: unknown; snippet?: { displayMessage?: unknown; publishedAt?: unknown; type?: unknown; [detail: string]: unknown }; authorDetails?: { channelId?: unknown; displayName?: unknown; isChatModerator?: unknown; isChatOwner?: unknown; isChatSponsor?: unknown } }

/** One YouTube chat item as a message: text messages, and paid or member events as highlights; null for anything else (deleted, bans, polls). */
export function readYoutubeItem(item: YtItem): IncomingChat | null {
  const s = item.snippet;
  if (!s) return null;
  const isText = s.type === undefined || s.type === 'textMessageEvent';
  const hl = isText ? null : youtubeHighlight(item);
  if (!isText && !hl) return null;
  const text = hl ? hl.words || (typeof s.displayMessage === 'string' ? s.displayMessage : '') || hl.highlight.label : s.displayMessage;
  if (typeof text !== 'string') return null;
  const a = item.authorDetails ?? {};
  const badges = [a.isChatOwner === true ? 'Owner' : '', a.isChatModerator === true ? 'Mod' : '', a.isChatSponsor === true ? 'Member' : ''].filter(Boolean);
  const at = typeof s.publishedAt === 'string' ? Date.parse(s.publishedAt) : NaN;
  return {
    platform: 'youtube', externalId: typeof item.id === 'string' ? item.id : undefined,
    author: typeof a.displayName === 'string' ? a.displayName : '', text, at: Number.isFinite(at) ? at : undefined, badges,
    ...(typeof a.channelId === 'string' ? { authorId: a.channelId } : {}), ...(hl ? { highlight: hl.highlight } : {}),
  };
}

export class YoutubeChatAdapter implements ChatAdapter {
  readonly platform = 'youtube' as const;
  private status: AdapterStatus;
  private ctx: AdapterContext | null = null;
  private cancel: (() => void) | null = null;
  private pageToken = '';
  private chatId: string;
  private stopped = false;

  constructor(private deps: YoutubeChatDeps) {
    this.chatId = deps.liveChatId ?? '';
    this.status = this.make('connecting', '');
  }

  private make(state: AdapterStatus['state'], reason: string): AdapterStatus {
    const canReply = state === 'connected' && this.deps.canReply === true;
    return { platform: 'youtube', state, reason, canReply, replyReason: canReply ? '' : this.deps.canReply ? reason || 'Not connected.' : REPLY_OFF, mod: this.mod(state, reason) };
  }

  private mod(state: AdapterStatus['state'], reason: string): ModAbility {
    if (!this.deps.canModerate) return { ...NO_MOD(MOD_OFF), allow: { platform: 'youtube' } };
    if (state !== 'connected' || !this.chatId) return NO_MOD(reason || 'Not connected.');
    return { delete: true, timeout: true, ban: true, reason: '' };
  }

  private set(state: AdapterStatus['state'], reason: string): void {
    this.status = this.make(state, reason);
    this.ctx?.status(this.status);
  }

  current(): AdapterStatus { return this.status; }

  start(ctx: AdapterContext): void {
    this.ctx = ctx;
    this.stopped = false;
    this.set('connecting', '');
    this.schedule(0);
  }

  stop(): void {
    this.stopped = true;
    this.cancel?.();
    this.cancel = null;
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.cancel = (this.deps.wait ?? defaultWait)(ms, () => { void this.tick(); });
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }

  /** Spends `units` if the day still has them above the reserve. */
  private async afford(units: number): Promise<boolean> {
    const day = pacificDay(this.now());
    const used = await this.deps.quota.used(day);
    if (used + units > this.deps.limit - this.deps.reserve) return false;
    await this.deps.quota.add(day, units);
    return true;
  }

  private async tick(): Promise<void> {
    try {
      if (!this.chatId && !(await this.findChat())) return;
      if (!(await this.afford(YT_CHAT_UNITS.list))) {
        this.set('paused', 'Paused to save YouTube quota for uploads. Chat resumes after midnight Pacific time.');
        return;
      }
      const next = await this.poll();
      if (next !== null) this.schedule(next);
    } catch (error) {
      logger.warn('YouTube chat poll failed', { error: (error as Error).message });
      this.set('connecting', 'YouTube did not answer. Trying again.');
      this.schedule(RETRY_MS);
    }
  }

  /** The active broadcast's chat; not live yet means try again later. */
  private async findChat(): Promise<boolean> {
    if (!(await this.afford(YT_CHAT_UNITS.broadcasts))) {
      this.set('paused', 'Paused to save YouTube quota for uploads.');
      return false;
    }
    const res = await this.deps.http(`${YT_API}/liveBroadcasts?part=snippet&broadcastStatus=active&broadcastType=all&maxResults=1`, { headers: { Authorization: `Bearer ${await this.deps.token()}` } });
    const body = (await res.json().catch(() => ({}))) as { items?: Array<{ snippet?: { liveChatId?: unknown } }> };
    const id = body.items?.[0]?.snippet?.liveChatId;
    if (!res.ok || typeof id !== 'string') {
      this.set('connecting', 'Waiting for the YouTube broadcast to start.');
      this.schedule(RETRY_MS * 2);
      return false;
    }
    this.chatId = id;
    return true;
  }

  /** One page of chat; returns the wait before the next poll, or null when polling ends. */
  private async poll(): Promise<number | null> {
    const q = new URLSearchParams({ liveChatId: this.chatId, part: 'snippet,authorDetails', maxResults: '200' });
    if (this.pageToken) q.set('pageToken', this.pageToken);
    const res = await this.deps.http(`${YT_API}/liveChat/messages?${q.toString()}`, { headers: { Authorization: `Bearer ${await this.deps.token()}` } });
    const body = (await res.json().catch(() => ({}))) as { items?: YtItem[]; nextPageToken?: unknown; pollingIntervalMillis?: unknown; offlineAt?: unknown; error?: { errors?: Array<{ reason?: string }> } };
    if (!res.ok) return this.failed(res.status, body.error?.errors?.[0]?.reason ?? '');
    const first = !this.pageToken;
    if (typeof body.nextPageToken === 'string') this.pageToken = body.nextPageToken;
    if (this.status.state !== 'connected') this.set('connected', '');
    // The first page is the backlog from before Cue was watching: only the newest few are shown.
    for (const item of (body.items ?? []).slice(first ? -20 : 0)) {
      const m = readYoutubeItem(item);
      if (m) this.ctx?.push(m);
    }
    if (typeof body.offlineAt === 'string') {
      this.set('not-connected', 'The YouTube broadcast has ended.');
      return null;
    }
    const asked = typeof body.pollingIntervalMillis === 'number' ? body.pollingIntervalMillis : MIN_POLL_MS * 2;
    return Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, asked));
  }

  private async failed(status: number, reason: string): Promise<number | null> {
    if (reason === 'quotaExceeded' || reason === 'rateLimitExceeded') {
      if (reason === 'quotaExceeded') await this.deps.quota.exhaust(pacificDay(this.now()), this.deps.limit);
      this.set('paused', 'YouTube quota is used up for today. Chat resumes after midnight Pacific time.');
      return null;
    }
    if (reason === 'liveChatEnded' || reason === 'liveChatNotFound' || status === 404) {
      this.set('not-connected', 'The YouTube chat has ended.');
      return null;
    }
    if (status === 401 || status === 403) {
      this.set('failed', 'YouTube refused access. Reconnect YouTube in Settings.');
      return null;
    }
    this.set('connecting', 'YouTube did not answer. Trying again.');
    return RETRY_MS;
  }

  async send(text: string): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!this.status.canReply) return { ok: false, message: this.status.replyReason };
    if (!(await this.afford(YT_CHAT_UNITS.insert))) return { ok: false, message: 'Not enough YouTube quota left today to reply.' };
    const res = await this.deps.http(`${YT_API}/liveChat/messages?part=snippet`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.deps.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ snippet: { liveChatId: this.chatId, type: 'textMessageEvent', textMessageDetails: { messageText: text } } }),
    });
    return res.ok ? { ok: true } : { ok: false, message: 'YouTube did not take the reply.' };
  }

  /** Delete on YouTube, or time out (YT_TIMEOUT_S unless given) / ban the author's channel from this chat. */
  async moderate(m: StreamChatMessage, action: ModAction, seconds = YT_TIMEOUT_S): Promise<ModResult> {
    const can = this.status.mod;
    if (!can[action]) return { ok: false, message: can.reason || 'Not available on YouTube.' };
    if (action === 'delete' && !m.externalId) return { ok: false, message: 'YouTube did not give this message an id to delete.' };
    if (action !== 'delete' && !m.authorId) return { ok: false, message: 'YouTube did not say who sent this message.' };
    if (!(await this.afford(action === 'delete' ? YT_CHAT_UNITS.delete : YT_CHAT_UNITS.ban))) return { ok: false, message: 'Not enough YouTube quota left today. Do it in YouTube Studio.' };
    const auth = { Authorization: `Bearer ${await this.deps.token()}` };
    const res = action === 'delete'
      ? await this.deps.http(`${YT_API}/liveChat/messages?id=${encodeURIComponent(String(m.externalId))}`, { method: 'DELETE', headers: auth })
      : await this.deps.http(`${YT_API}/liveChat/bans?part=snippet`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ snippet: { liveChatId: this.chatId, type: action === 'ban' ? 'permanent' : 'temporary', ...(action === 'timeout' ? { banDurationSeconds: seconds } : {}), bannedUserDetails: { channelId: m.authorId } } }),
      });
    if (res.ok) return { ok: true };
    if (res.status === 403) return { ok: false, message: 'YouTube refused: only the channel owner or its moderators can do that.' };
    if (res.status === 404) return { ok: false, message: 'YouTube no longer has that message.' };
    return { ok: false, message: 'YouTube did not take it. Try again.' };
  }
}
