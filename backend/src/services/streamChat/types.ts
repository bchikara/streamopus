/**
 * Stream chat aggregation (tracker stream-chat-aggregation): one combined
 * chat from the stream's destinations for the host and producers, Restream
 * Chat and StreamYard's comment feed being the pattern. Each platform is an
 * adapter that turns its own chat into `IncomingChat` and, where the
 * platform's API allows, sends a reply back. Messages live in memory only
 * (a capped ring buffer per session, services/streamChat/hub.ts).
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
}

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
}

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
}

/** An adapter that never connects, with the reason shown in the panel (no credentials, not built, turned off). */
export function notConnected(platform: ChatPlatform, reason: string): ChatAdapter {
  const status: AdapterStatus = { platform, state: 'not-connected', reason, canReply: false, replyReason: reason };
  return {
    platform,
    start: (ctx) => { ctx.status(status); },
    stop: () => undefined,
    current: () => status,
    send: async () => ({ ok: false, message: reason }),
  };
}
