/**
 * The combined stream chat as the studio receives it (backend
 * services/streamChat/, socket `streamchat:*`, crew only). The server already
 * cleaned every message (no markup, one line, capped); this checks the shape,
 * merges pushed batches into the list the panel shows, and answers the small
 * questions the panel asks (what a platform is called, why replies are off).
 */

export type ChatPlatform = 'youtube' | 'twitch' | 'facebook' | 'kick' | 'cue';
export type ConnectionState = 'connected' | 'connecting' | 'not-connected' | 'paused' | 'failed';

export type HighlightKind = 'superchat' | 'supersticker' | 'member' | 'gift' | 'bits' | 'sub';
export interface ChatHighlight { kind: HighlightKind; label: string; amount?: number; currency?: string }
export type ModAction = 'delete' | 'timeout' | 'ban';
export type Removed = 'deleted' | 'timeout' | 'ban';

export interface StreamChatMessage {
  id: string; platform: ChatPlatform; author: string; text: string; masked: string; at: number; badges: string[]; hidden: boolean;
  highlight?: ChatHighlight;
  /** Set once a moderation action went through on the platform. */
  removed?: Removed;
}
/** What moderation the platform allows now; `allow` names the account to ask for permission (incremental consent). */
export interface ModAbility { delete: boolean; timeout: boolean; ban: boolean; reason: string; allow?: 'youtube' | 'twitch' | 'facebook' }
export interface PlatformStatus { platform: ChatPlatform; state: ConnectionState; reason: string; canReply: boolean; replyReason: string; mod: ModAbility }
export interface ChatAir { id: string; platform: ChatPlatform; author: string; text: string; at: number }

export interface StreamChatState {
  messages: StreamChatMessage[];
  /** Paid and member events (the highlight lane); the server keeps its own list so a busy chat never drops them. */
  highlights: StreamChatMessage[];
  statuses: PlatformStatus[];
  mask: boolean;
  air: ChatAir | null;
}

/** A request to the server (backend services/streamChat/actions.ts parseStreamChatAction). */
export type StreamChatAction =
  | { type: 'hide' | 'unhide' | 'air'; id: string }
  | { type: 'air-off' }
  | { type: 'reply'; id: string; text: string }
  | { type: 'mask'; on: boolean }
  | { type: ModAction; id: string };

/** What the panel keeps; the server holds 500, the panel the same. */
export const KEEP = 500;
/** Replies are capped on the server at this many characters (backend MAX_REPLY). */
export const MAX_REPLY = 200;

export const PLATFORMS: ReadonlyArray<ChatPlatform> = ['youtube', 'twitch', 'facebook', 'kick', 'cue'];
export const PLATFORM_LABEL: Record<ChatPlatform, string> = { youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', kick: 'Kick', cue: 'Watch page' };

const STATES: ReadonlyArray<ConnectionState> = ['connected', 'connecting', 'not-connected', 'paused', 'failed'];
const KINDS: ReadonlyArray<HighlightKind> = ['superchat', 'supersticker', 'member', 'gift', 'bits', 'sub'];
const REMOVED: ReadonlyArray<Removed> = ['deleted', 'timeout', 'ban'];
/** The lane keeps this many (the server keeps 30). */
export const LANE_KEEP = 30;
/** A timeout from the panel lasts this long (backend actions.ts TIMEOUT_S). */
export const TIMEOUT_MIN = 5;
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
    ...(readHighlight(raw.highlight) ? { highlight: readHighlight(raw.highlight) } : {}),
    ...((REMOVED as readonly unknown[]).includes(raw.removed) ? { removed: raw.removed as Removed } : {}),
  };
}

export function readHighlight(raw: unknown): ChatHighlight | undefined {
  if (!isObj(raw) || !(KINDS as readonly unknown[]).includes(raw.kind)) return undefined;
  const label = str(raw.label, 60);
  if (!label) return undefined;
  return { kind: raw.kind as HighlightKind, label, ...(typeof raw.amount === 'number' ? { amount: raw.amount } : {}), ...(typeof raw.currency === 'string' ? { currency: raw.currency.slice(0, 3) } : {}) };
}

function readMod(raw: unknown): ModAbility {
  if (!isObj(raw)) return { delete: false, timeout: false, ban: false, reason: '' };
  const allow = isObj(raw.allow) && ['youtube', 'twitch', 'facebook'].includes(String(raw.allow.platform)) ? (raw.allow.platform as ModAbility['allow']) : undefined;
  return { delete: raw.delete === true, timeout: raw.timeout === true, ban: raw.ban === true, reason: str(raw.reason, 200), ...(allow ? { allow } : {}) };
}

export function readStatus(raw: unknown): PlatformStatus | null {
  if (!isObj(raw) || !isPlatform(raw.platform) || !(STATES as readonly unknown[]).includes(raw.state)) return null;
  return { platform: raw.platform, state: raw.state as ConnectionState, reason: str(raw.reason, 200), canReply: raw.canReply === true, replyReason: str(raw.replyReason, 200), mod: readMod(raw.mod) };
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
  const messages = readMessages(raw.messages).slice(-KEEP);
  return { messages, highlights: addToLane(readMessages(raw.highlights), messages), statuses: readStatuses(raw.statuses), mask: raw.mask !== false, air: readChatAir(raw.air) };
}

/** The lane after new messages: their highlights joined (repeats dropped), oldest trimmed past LANE_KEEP. */
export function addToLane(lane: StreamChatMessage[], batch: StreamChatMessage[]): StreamChatMessage[] {
  const fresh = batch.filter((m) => m.highlight && !lane.some((x) => x.id === m.id));
  if (!fresh.length) return lane;
  const next = lane.concat(fresh);
  return next.length > LANE_KEEP ? next.slice(next.length - LANE_KEEP) : next;
}

/** A change to one message (hidden, removed) applied wherever it is shown. */
export const patchMessage = (list: StreamChatMessage[], id: string, patch: Partial<Pick<StreamChatMessage, 'hidden' | 'removed'>>): StreamChatMessage[] =>
  list.some((m) => m.id === id) ? list.map((m) => (m.id === id ? { ...m, ...patch } : m)) : list;

/** What the moderation menu shows for one message: each action on or off, the one reason, and whether Allow can fix it. */
export function modMenu(m: StreamChatMessage, statuses: PlatformStatus[]): { on: Record<ModAction, boolean>; reason: string; allow?: ModAbility['allow'] } {
  const s = statuses.find((x) => x.platform === m.platform);
  const mod = s?.mod ?? { delete: false, timeout: false, ban: false, reason: `${PLATFORM_LABEL[m.platform]} chat is not connected.` };
  if (m.removed) return { on: { delete: false, timeout: false, ban: false }, reason: REMOVED_LINE[m.removed] };
  return { on: { delete: mod.delete, timeout: mod.timeout, ban: mod.ban }, reason: mod.reason, ...(mod.allow ? { allow: mod.allow } : {}) };
}

export const REMOVED_LINE: Record<Removed, string> = {
  deleted: 'Deleted on the platform', timeout: `Timed out for ${TIMEOUT_MIN} minutes`, ban: 'Banned from the chat',
};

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

/** "1:02:03" or "2:03" on a take's clock (saved chat in the Library and the editor). */
export function takeClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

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

/** The one line under the platform chips: the first problem worth reading, or ''. The watch page chip carries its own reason (no watch page chat is not a problem). */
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
