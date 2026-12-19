/**
 * Stream chat aggregation (tracker stream-chat-aggregation): one combined
 * chat from the stream's destinations for the host and producers, Restream
 * Chat and StreamYard's comment feed being the pattern. Each platform is an
 * adapter that turns its own chat into `IncomingChat` and, where the
 * platform's API allows, sends a reply back and moderates. The crew sees a
 * capped ring buffer per session (services/streamChat/hub.ts); messages that
 * arrive while a take is recording are also saved with that take
 * (services/streamChat/persist.ts, models/StreamChatMessage.ts).
 */

export const CHAT_PLATFORMS = ['youtube', 'twitch', 'facebook', 'kick', 'cue'] as const;
export type ChatPlatform = (typeof CHAT_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<ChatPlatform, string> = {
  youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', kick: 'Kick', cue: 'Watch page',
};

/** What an adapter hands the hub: raw text, before cleaning. */
export interface IncomingChat {
  platform: ChatPlatform;
  /** The platform's own id, when it has one (dedupes a re-delivered message). */
  externalId?: string;
  author: string;
  text: string;
  at?: number;
  /** Moderator, member, subscriber... as the platform calls it, already short. */
  badges?: string[];
  /** The author's id on the platform (YouTube channel id, Twitch user id, Facebook user id): needed to time out or ban. */
  authorId?: string;
  /** A paid or member event (Super Chat, Bits...): goes to the highlight lane too. */
  highlight?: ChatHighlight;
}

export const HIGHLIGHT_KINDS = ['superchat', 'supersticker', 'member', 'gift', 'bits', 'sub'] as const;
export type HighlightKind = (typeof HIGHLIGHT_KINDS)[number];

/** What makes a message stand out: shown in the highlight lane, never sent to the Alerts card (it has its own sources). */
export interface ChatHighlight {
  kind: HighlightKind;
  /** Money in the currency's units, Bits, months or gifted memberships, by kind. */
  amount?: number;
  currency?: string;
  /** One short line: "Super Chat $5.00", "100 Bits", "Gifted 5 memberships". */
  label: string;
}

export type ModAction = 'delete' | 'timeout' | 'ban';
/** How a message was dealt with on the platform. */
export type Removed = 'deleted' | 'timeout' | 'ban';

/** One message as the crew sees it. */
export interface StreamChatMessage {
  id: string;
  platform: ChatPlatform;
  author: string;
  /** Cleaned text (no markup, capped). */
  text: string;
  /** The same text with rude words masked; equal to `text` when nothing was masked. */
  masked: string;
  at: number;
  badges: string[];
  hidden: boolean;
  /** The platform's message id (to delete it there). */
  externalId?: string;
  authorId?: string;
  highlight?: ChatHighlight;
  /** Set once a moderation action went through on the platform. */
  removed?: Removed;
}

export type ConnectionState = 'connected' | 'connecting' | 'not-connected' | 'paused' | 'failed';

/** What the panel shows per platform: whether chat flows, and why not. */
export interface AdapterStatus {
  platform: ChatPlatform;
  state: ConnectionState;
  /** One calm line: why it is not connected, or why it paused. */
  reason: string;
  /** Replies can be sent back to this platform. */
  canReply: boolean;
  /** Why replies are off, when they are. */
  replyReason: string;
  /** Moderation this platform allows here and now, with why not. */
  mod: ModAbility;
}

/** Which moderation actions work, why the others do not, and whether asking for permission would fix it. */
export interface ModAbility {
  delete: boolean;
  timeout: boolean;
  ban: boolean;
  /** One calm line when something is off ('' when all is on). */
  reason: string;
  /** The connected account to ask for moderation permission (incremental consent), when that is what is missing. */
  allow?: { platform: 'youtube' | 'twitch' | 'facebook' };
}

export const NO_MOD = (reason: string): ModAbility => ({ delete: false, timeout: false, ban: false, reason });

export type ModResult = { ok: true } | { ok: false; message: string };

export interface AdapterContext {
  /** Hand a new message to the hub. */
  push: (m: IncomingChat) => void;
  /** Tell the hub the status changed. */
  status: (s: AdapterStatus) => void;
}

export interface ChatAdapter {
  readonly platform: ChatPlatform;
  start(ctx: AdapterContext): void;
  stop(): void;
  current(): AdapterStatus;
  /** Sends a reply as the connected account. Refuses with a reason when it cannot. */
  send(text: string): Promise<{ ok: true } | { ok: false; message: string }>;
  /** Deletes the message, or times out / bans its author, on the platform. Absent: no moderation. */
  moderate?(m: StreamChatMessage, action: ModAction, seconds?: number): Promise<ModResult>;
}

/** An adapter that never connects, with the reason shown in the panel (no credentials, not built, turned off). */
export function notConnected(platform: ChatPlatform, reason: string): ChatAdapter {
  const status: AdapterStatus = { platform, state: 'not-connected', reason, canReply: false, replyReason: reason, mod: NO_MOD(reason) };
  return {
    platform,
    start: (ctx) => { ctx.status(status); },
    stop: () => undefined,
    current: () => status,
    send: async () => ({ ok: false, message: reason }),
  };
}
