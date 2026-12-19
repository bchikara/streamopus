import { logger } from '../../utils/logger';
import { readJson, studioStore } from '../studioStore';
import { cleanAuthor, cleanText } from './sanitize';
import { CHAT_PLATFORMS, type ChatPlatform } from './types';

/**
 * The chat message shown on stream ("Chat highlight", Restream's and
 * StreamYard's "show comment on screen"). Kept in the studio store (Redis)
 * like the poll on air, so the stage state built on any server instance
 * carries it to the stream renderer (services/stageState.ts show.chat).
 * It holds only the shown name and text, and goes away 6 hours after it
 * was last set even if nobody takes it off.
 */

export interface ChatAir { id: string; platform: ChatPlatform; author: string; text: string; at: number }

const TTL_SECONDS = 6 * 60 * 60;
const keyOf = (sessionId: string) => `studio:streamchat-air:${sessionId}`;

export function readChatAir(raw: unknown): ChatAir | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const text = cleanText(r.text);
  if (typeof r.id !== 'string' || !text || !(CHAT_PLATFORMS as readonly string[]).includes(String(r.platform))) return null;
  return { id: r.id.slice(0, 32), platform: r.platform as ChatPlatform, author: cleanAuthor(r.author), text, at: typeof r.at === 'number' ? r.at : 0 };
}

export async function setChatAir(sessionId: string, air: ChatAir | null): Promise<void> {
  if (air) await studioStore().set(keyOf(sessionId), JSON.stringify(air), TTL_SECONDS);
  else await studioStore().del(keyOf(sessionId));
}

/** For the stage state; null when nothing is shown or the store cannot be read. */
export async function streamChatAirOf(sessionId: string): Promise<ChatAir | null> {
  try {
    return readChatAir(await readJson<unknown>(keyOf(sessionId), null));
  } catch (error) {
    logger.warn('Chat highlight not read', { sessionId, error: (error as Error).message });
    return null;
  }
}
