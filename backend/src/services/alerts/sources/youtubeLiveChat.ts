import type { AlertSourceAdapter, RawAlert } from '../sources';
import type { ReaderEvent, YtChatConsumer } from '../../youtubeChat/types';
import { num, rec, str, type SourceStatus, type Timers } from './common';

/**
 * YouTube alerts (Super Chats, Super Stickers, new members, member
 * milestones, gifted memberships) from the live chat of the host's own
 * active broadcast, read through their connected YouTube channel
 * (Settings > Publishing accounts; youtube.readonly is enough). The chat is
 * not read here: this source subscribes to the shared reader
 * (services/youtubeChat), which reads each broadcast's chat once for the
 * alerts and the combined stream chat together, on the alerts' own pace and
 * quota slice when they listen alone (ALERT_YOUTUBE_POLL_MS floor, doubled
 * when quiet; ALERT_YOUTUBE_DAILY_UNITS). Chat older than the moment this
 * source started is never turned into an alert, and repeats are dropped by
 * the alert line's de-dupe (event id).
 * OWNER-CONFIRM: field names per developers.google.com/youtube/v3/live/docs
 * (liveBroadcasts.list, liveChatMessages.list) on 2026-11-27.
 */

export interface YouTubeChatDeps {
  timers: Timers;
  /** The connected YouTube channel (SocialAccount id) behind an alert row; null when there is none. */
  channelOf: (alertRowId: string) => Promise<string | null>;
  /** The shared reader (services/youtubeChat/wiring.ts subscribeYoutubeChat). */
  subscribe: (c: YtChatConsumer) => () => void;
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

const authNote = 'YouTube no longer lets Cue read your live chat. Reconnect your channel in Settings > Publishing accounts.';
const quotaNote = 'Paused to save YouTube quota. Alerts start again after midnight Pacific time.';
const noChannel = 'Your YouTube channel is not connected. Connect it in Settings > Publishing accounts.';

/** Chat items newer than `since` that are alerts. */
export function alertsOf(items: unknown[], since: number): RawAlert[] {
  const out: RawAlert[] = [];
  for (const item of items) {
    const at = Date.parse(str(rec(rec(item).snippet).publishedAt));
    if (Number.isFinite(at) && at < since) continue;
    const raw = mapYouTubeChat(item);
    if (raw) out.push(raw);
  }
  return out;
}

/** The shared reader's news in this source's words. */
export function alertStatusOf(ev: ReaderEvent): SourceStatus {
  switch (ev.state) {
    case 'listening': return { state: 'listening' };
    case 'retrying': return { state: 'retrying' };
    case 'over-budget': case 'quota': return { state: 'paused-quota', note: quotaNote };
    case 'refused': return { state: 'reconnect', note: ev.note || authNote };
    default: return { state: 'idle', note: 'Waiting for your YouTube stream to start.' };
  }
}

export function youtubeChatAdapter(deps: YouTubeChatDeps): AlertSourceAdapter {
  return {
    platform: 'youtube',
    async connect(ctx) {
      const since = deps.timers.now();
      ctx.status({ state: 'connecting' });
      const channel = await deps.channelOf(ctx.accountId ?? '');
      if (!channel) { ctx.status({ state: 'reconnect', note: noChannel }); return; }
      if (ctx.signal.aborted) return;
      await new Promise<void>((resolve) => {
        let off: () => void = () => undefined;
        const end = (): void => { off(); ctx.signal.removeEventListener('abort', end); resolve(); };
        off = deps.subscribe({
          kind: 'alerts', sessionId: ctx.sessionId, accountId: channel, since,
          onPage: (p) => {
            // A replay for a late stream chat is old news, never an alert.
            if (p.backlog || ctx.signal.aborted) return;
            for (const raw of alertsOf(p.items, since)) ctx.emit(raw);
          },
          onEvent: (ev) => {
            if (ctx.signal.aborted) return;
            ctx.status(alertStatusOf(ev));
            if (ev.state === 'refused') end();
          },
        });
        ctx.signal.addEventListener('abort', end, { once: true });
      });
    },
  };
}
