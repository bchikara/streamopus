import { cleanLine } from './sanitize';
import { CHAT_PLATFORMS, type ChatPlatform } from './types';

/**
 * What the crew may do with the combined chat, parsed from the socket
 * payload (`streamchat:act`). Anything else is refused before it reaches the
 * hub.
 */

export const MAX_REPLY = 200;

export type StreamChatAction =
  | { type: 'hide'; id: string }
  | { type: 'unhide'; id: string }
  | { type: 'air'; id: string }
  | { type: 'air-off' }
  | { type: 'reply'; id: string; text: string }
  | { type: 'mask'; on: boolean }
  /** On the platform: delete the message, time its author out for TIMEOUT_S, or ban them. */
  | { type: 'delete' | 'timeout' | 'ban'; id: string };

/** A timeout from the panel lasts five minutes (YouTube's default; Twitch's /timeout is ten). */
export const TIMEOUT_S = 300;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const idOf = (v: unknown): string | null => (typeof v === 'string' && /^[\w-]{1,32}$/.test(v) ? v : null);

export function parseStreamChatAction(raw: unknown): StreamChatAction | null {
  if (!isObj(raw)) return null;
  const id = idOf(raw.id);
  switch (raw.type) {
    case 'hide': case 'unhide': case 'air': case 'delete': case 'timeout': case 'ban':
      return id ? { type: raw.type, id } : null;
    case 'air-off':
      return { type: 'air-off' };
    case 'mask':
      return typeof raw.on === 'boolean' ? { type: 'mask', on: raw.on } : null;
    case 'reply': {
      const text = cleanLine(raw.text, MAX_REPLY);
      return id && text ? { type: 'reply', id, text } : null;
    }
    default:
      return null;
  }
}

export const isChatPlatform = (v: unknown): v is ChatPlatform => typeof v === 'string' && (CHAT_PLATFORMS as readonly string[]).includes(v);
