import mongoose from 'mongoose';
import { Workspace } from '../../models/Workspace';
import { logger } from '../../utils/logger';
import { DEFAULT_BLOCKED_WORDS, cleanLine, wordMasker } from './sanitize';

/**
 * The blocked-words list of a workspace (Twitch's "Blocked terms", YouTube
 * Studio's "Blocked words"): Cue's starting list, which the workspace can turn
 * off, plus its own words and phrases. Stored on
 * `Workspace.settings.chatWords`; owners and admins change it
 * (controllers/streamChatController.ts). A listed word in a viewer's message
 * is masked in the panel and on stream while the mask is on; nothing is sent
 * to the platform. A hub reads it when it opens and again at most every
 * CACHE_MS, so a change reaches a live chat within a minute.
 */

export const MAX_WORDS = 200;
export const MAX_WORD_CHARS = 40;
const CACHE_MS = 60_000;

export interface ChatWords { useDefaults: boolean; words: string[] }

export const EMPTY_WORDS: ChatWords = { useDefaults: true, words: [] };

/** One entry: lower case, one line, no markup, 2 to 40 characters; '' when it is not usable. */
export function cleanWord(raw: unknown): string {
  const w = cleanLine(raw, MAX_WORD_CHARS + 1).toLowerCase();
  return w.length >= 2 && w.length <= MAX_WORD_CHARS && !w.endsWith('…') ? w : '';
}

/** What is stored, read safely (defaults when absent or broken). */
export function readChatWords(raw: unknown): ChatWords {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_WORDS };
  const r = raw as Record<string, unknown>;
  const words = Array.isArray(r.words) ? [...new Set(r.words.map(cleanWord).filter(Boolean))].slice(0, MAX_WORDS) : [];
  return { useDefaults: r.useDefaults !== false, words };
}

export type WordsPatch = { ok: true; value: ChatWords } | { ok: false; message: string };

/** A PUT body: `{useDefaults?, words?}`; unknown keys and unusable lists are refused with a reason. */
export function readWordsPatch(body: unknown, current: ChatWords): WordsPatch {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, message: 'Send the blocked words as {useDefaults, words}.' };
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some((k) => k !== 'useDefaults' && k !== 'words')) return { ok: false, message: 'Only useDefaults and words can be changed.' };
  if (b.useDefaults !== undefined && typeof b.useDefaults !== 'boolean') return { ok: false, message: 'useDefaults is on or off.' };
  if (b.words !== undefined && !Array.isArray(b.words)) return { ok: false, message: 'words is a list.' };
  const list = Array.isArray(b.words) ? b.words : current.words;
  if (list.length > MAX_WORDS) return { ok: false, message: `At most ${MAX_WORDS} words.` };
  if (list.some((w) => typeof w !== 'string' || (w.trim() !== '' && !cleanWord(w)))) return { ok: false, message: `Each word is 2 to ${MAX_WORD_CHARS} characters.` };
  const words = [...new Set(list.map(cleanWord).filter(Boolean))];
  return { ok: true, value: { useDefaults: typeof b.useDefaults === 'boolean' ? b.useDefaults : current.useDefaults, words } };
}

/** Every word that is masked under these settings. */
export const effectiveWords = (w: ChatWords): string[] => [...new Set([...(w.useDefaults ? DEFAULT_BLOCKED_WORDS : []), ...w.words])];

export const maskerFor = (w: ChatWords): ((text: string) => string) => wordMasker(effectiveWords(w));

const cache = new Map<string, { at: number; words: ChatWords }>();

/** The workspace's list, cached briefly; the defaults when it cannot be read. */
export async function chatWordsOf(workspaceId: string, now = Date.now()): Promise<ChatWords> {
  const hit = cache.get(workspaceId);
  if (hit && now - hit.at < CACHE_MS) return hit.words;
  let words = { ...EMPTY_WORDS };
  try {
    if (mongoose.Types.ObjectId.isValid(workspaceId)) {
      const ws = await Workspace.findById(workspaceId).select('settings.chatWords').lean<{ settings?: { chatWords?: unknown } }>();
      words = readChatWords(ws?.settings?.chatWords);
    }
  } catch (error) {
    logger.warn('Blocked words not read; using the starting list', { workspaceId, error: (error as Error).message });
  }
  cache.set(workspaceId, { at: now, words });
  return words;
}

/** A change was saved: the next read takes it. */
export const forgetChatWords = (workspaceId: string): void => { cache.delete(workspaceId); };
