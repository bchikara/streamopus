/**
 * The combined stream chat as the studio receives it (backend
 * services/streamChat/, socket `streamchat:*`, crew only). The server already
 * cleaned every message (no markup, one line, capped); this checks the shape,
 * merges pushed batches into the list the panel shows, and answers the small
 * questions the panel asks (what a platform is called, why replies are off).
 */

export type ChatPlatform = 'youtube' | 'twitch' | 'facebook' | 'kick' | 'cue';
export type ConnectionState = 'connected' | 'connecting' | 'not-connected' | 'paused' | 'failed';

export interface StreamChatMessage {
  id: string; platform: ChatPlatform; author: string; text: string; masked: string; at: number; badges: string[]; hidden: boolean;
}
export interface PlatformStatus { platform: ChatPlatform; state: ConnectionState; reason: string; canReply: boolean; replyReason: string }
export interface ChatAir { id: string; platform: ChatPlatform; author: string; text: string; at: number }

export interface StreamChatState {
  messages: StreamChatMessage[];
  statuses: PlatformStatus[];
  mask: boolean;
  air: ChatAir | null;
}

/** A request to the server (backend services/streamChat/actions.ts parseStreamChatAction). */
export type StreamChatAction =
  | { type: 'hide' | 'unhide' | 'air'; id: string }
  | { type: 'air-off' }
  | { type: 'reply'; id: string; text: string }
  | { type: 'mask'; on: boolean };

/** What the panel keeps; the server holds 500, the panel the same. */
export const KEEP = 500;
/** Replies are capped on the server at this many characters (backend MAX_REPLY). */
export const MAX_REPLY = 200;

export const PLATFORMS: ReadonlyArray<ChatPlatform> = ['youtube', 'twitch', 'facebook', 'kick', 'cue'];
export const PLATFORM_LABEL: Record<ChatPlatform, string> = { youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', kick: 'Kick', cue: 'Watch page' };

const STATES: ReadonlyArray<ConnectionState> = ['connected', 'connecting', 'not-connected', 'paused', 'failed'];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
export const isPlatform = (v: unknown): v is ChatPlatform => typeof v === 'string' && (PLATFORMS as readonly string[]).includes(v);

export function readMessage(raw: unknown): StreamChatMessage | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || !isPlatform(raw.platform)) return null;
  const text = str(raw.text, 400);
  if (!text) return null;
  return {
    id: raw.id.slice(0, 32), platform: raw.platform, author: str(raw.author, 60) || 'Viewer', text,
    masked: str(raw.masked, 400) || text, at: typeof raw.at === 'number' ? raw.at : 0,
    badges: Array.isArray(raw.badges) ? raw.badges.filter((b): b is string => typeof b === 'string').slice(0, 4) : [],
    hidden: raw.hidden === true,
  };
}

export function readStatus(raw: unknown): PlatformStatus | null {
  if (!isObj(raw) || !isPlatform(raw.platform) || !(STATES as readonly unknown[]).includes(raw.state)) return null;
  return { platform: raw.platform, state: raw.state as ConnectionState, reason: str(raw.reason, 200), canReply: raw.canReply === true, replyReason: str(raw.replyReason, 200) };
}

export function readChatAir(raw: unknown): ChatAir | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || !isPlatform(raw.platform)) return null;
  const text = str(raw.text, 400);
  return text ? { id: raw.id.slice(0, 32), platform: raw.platform, author: str(raw.author, 60) || 'Viewer', text, at: typeof raw.at === 'number' ? raw.at : 0 } : null;
}

const list = <T,>(raw: unknown, read: (x: unknown) => T | null): T[] => (Array.isArray(raw) ? raw.map(read).filter((x): x is T => x !== null) : []);

export const readStatuses = (raw: unknown): PlatformStatus[] => list(raw, readStatus);
export const readMessages = (raw: unknown): StreamChatMessage[] => list(raw, readMessage);

/** The snapshot `streamchat:state` (or GET /api/stream-chat/:id); null when it is not one. */
export function readState(raw: unknown): StreamChatState | null {
  if (!isObj(raw) || !Array.isArray(raw.messages) || !Array.isArray(raw.statuses)) return null;
  return { messages: readMessages(raw.messages).slice(-KEEP), statuses: readStatuses(raw.statuses), mask: raw.mask !== false, air: readChatAir(raw.air) };
}

/** A pushed batch joined to the list: repeats (same id) dropped, oldest trimmed past KEEP. */
export function addBatch(current: StreamChatMessage[], batch: StreamChatMessage[]): StreamChatMessage[] {
  if (!batch.length) return current;
  const have = new Set(current.map((m) => m.id));
  const fresh = batch.filter((m) => !have.has(m.id));
  if (!fresh.length) return current;
  const next = current.concat(fresh);
  return next.length > KEEP ? next.slice(next.length - KEEP) : next;
}

export const setHidden = (current: StreamChatMessage[], id: string, hidden: boolean): StreamChatMessage[] =>
  current.map((m) => (m.id === id && m.hidden !== hidden ? { ...m, hidden } : m));

/** The text the crew reads: masked while the mask is on, like what goes on stream. */
export const shownText = (m: StreamChatMessage, mask: boolean): string => (mask ? m.masked : m.text);

/** Messages for the current filter ('all' or one platform). */
export const filterBy = (messages: StreamChatMessage[], platform: ChatPlatform | 'all'): StreamChatMessage[] =>
  platform === 'all' ? messages : messages.filter((m) => m.platform === platform);

/** Why a reply to this message cannot go out, or '' when it can. */
export function replyBlock(m: StreamChatMessage, statuses: PlatformStatus[]): string {
  const s = statuses.find((x) => x.platform === m.platform);
  if (!s) return `${PLATFORM_LABEL[m.platform]} chat is not connected.`;
  return s.canReply ? '' : s.replyReason || `Replies to ${PLATFORM_LABEL[m.platform]} are not available.`;
}

/** The one line under the platform chips: the first problem worth reading, or ''. Watch page is always fine. */
export function statusLine(statuses: PlatformStatus[]): string {
  const order: ConnectionState[] = ['failed', 'paused', 'not-connected', 'connecting'];
  for (const state of order) {
    const s = statuses.find((x) => x.platform !== 'cue' && x.state === state && x.reason);
    if (s) return `${PLATFORM_LABEL[s.platform]}: ${s.reason}`;
  }
  return '';
}

/** "12:04" for a message time, on the viewer's clock. */
export function timeOf(at: number): string {
  if (!at) return '';
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
