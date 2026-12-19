/**
 * One YouTube live-chat reader per broadcast, shared by the two features
 * that read the same chat: the combined stream chat (services/streamChat,
 * every message) and the YouTube alert source (services/alerts/sources,
 * Super Chats and members). Each liveChatMessages.list costs 5 units of the
 * project's daily YouTube quota, so the chat is read once and every page goes
 * to whoever listens. These are the shapes passed between the reader, the
 * per-instance hub and the two consumers.
 */

export type ChatKind = 'chat' | 'alerts';

/** A consumer that wants the chat, as the reader sees it (from every instance). */
export interface Want { kind: ChatKind; since: number }

/** What the reader tells one kind of consumer; each consumer words it for its own panel. */
export type ReaderState =
  | 'waiting' // no active broadcast on the channel yet
  | 'listening'
  | 'retrying' // YouTube did not answer; trying again by itself
  | 'over-budget' // this consumer's own quota rule says no more reads today
  | 'quota' // YouTube answered quotaExceeded (chat: also rate limited)
  | 'ended' // the chat or the broadcast ended
  | 'refused'; // the channel's token is gone or refused

export interface ReaderEvent {
  state: ReaderState;
  note?: string;
  /** Over budget or quota: when reads may start again (ms). */
  resumeAt?: number;
  chatId?: string;
}

/** One page of chat as YouTube gave it (raw items: each consumer maps its own). */
export interface PageMsg {
  t: 'page';
  chatId: string;
  items: unknown[];
  /** The first page of a chat: its backlog from before anyone listened. */
  first: boolean;
  /** A replay of the last few items for a stream chat that joined late; never for alerts. */
  backlog: boolean;
}

export interface EventMsg { t: 'event'; kind: ChatKind; ev: ReaderEvent }

export type BusMsg = PageMsg | EventMsg;

/** A local listener: the stream chat's YouTube adapter or the YouTube alert source. */
export interface YtChatConsumer {
  kind: ChatKind;
  sessionId: string;
  /** The connected YouTube channel (SocialAccount id) whose broadcast is read. */
  accountId: string;
  /** When this consumer started: alerts never see chat from before it. */
  since: number;
  onPage(p: PageMsg): void;
  onEvent(ev: ReaderEvent): void;
}
