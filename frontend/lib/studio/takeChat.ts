import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import { PLATFORM_LABEL, isPlatform, readHighlight, type ChatHighlight, type ChatPlatform, type Removed } from './streamChat';

/**
 * The viewer chat saved with a take (backend controllers/takeChatController.ts),
 * for the Library session page and the editor's Chat panel: each message at
 * its time on the take's clock, the text as the crew saw it masked, what the
 * crew did with it, and the CSV / JSON downloads.
 */

export interface SavedChatMessage {
  id: string; platform: ChatPlatform; author: string; text: string; masked: string; takeMs: number; at: string;
  hidden: boolean; removed?: Removed; highlight?: ChatHighlight; badges: string[];
}

const REMOVED: readonly string[] = ['deleted', 'timeout', 'ban'];

export function readSaved(raw: unknown): SavedChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !isPlatform(r.platform) || typeof r.text !== 'string' || typeof r.takeMs !== 'number') return null;
  const highlight = readHighlight(r.highlight);
  return {
    id: r.id, platform: r.platform, author: typeof r.author === 'string' ? r.author : 'Viewer', text: r.text, masked: typeof r.masked === 'string' ? r.masked : r.text,
    takeMs: Math.max(0, r.takeMs), at: typeof r.at === 'string' ? r.at : '', hidden: r.hidden === true,
    badges: Array.isArray(r.badges) ? r.badges.filter((b): b is string => typeof b === 'string') : [],
    ...(typeof r.removed === 'string' && REMOVED.includes(r.removed) ? { removed: r.removed as Removed } : {}), ...(highlight ? { highlight } : {}),
  };
}

export type TakeChat = { ok: true; messages: SavedChatMessage[] } | { ok: false; message: string };

export async function loadTakeChat(recordingId: string): Promise<TakeChat> {
  const r = await api.get<unknown>(`/api/recordings/${encodeURIComponent(recordingId)}/stream-chat`);
  if (r.success === false) return { ok: false, message: r.message || 'Could not load the stream chat.' };
  const list = (r as unknown as { messages?: unknown }).messages;
  return { ok: true, messages: (Array.isArray(list) ? list : []).map(readSaved).filter((m): m is SavedChatMessage => m !== null) };
}

export async function deleteTakeChat(recordingId: string): Promise<{ ok: boolean; message: string }> {
  const r = await api.delete<unknown>(`/api/recordings/${encodeURIComponent(recordingId)}/stream-chat`);
  return r.success === false ? { ok: false, message: r.message || 'Could not delete the stream chat.' } : { ok: true, message: '' };
}

export const takeChatExportUrl = (recordingId: string, format: 'csv' | 'json'): string =>
  `${API_BASE_URL}/api/recordings/${encodeURIComponent(recordingId)}/stream-chat/export?format=${format}`;

/** "12 messages from YouTube and Twitch". */
export function chatSummary(list: SavedChatMessage[]): string {
  if (!list.length) return '';
  const where = [...new Set(list.map((m) => PLATFORM_LABEL[m.platform]))];
  const names = where.length > 1 ? `${where.slice(0, -1).join(', ')} and ${where[where.length - 1]}` : where[0];
  return `${list.length} message${list.length === 1 ? '' : 's'} from ${names}`;
}
