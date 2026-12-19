import type { Layer } from './scene';

/**
 * The viewer comment on stream (backend services/streamChat/chatAir.ts),
 * carried in the show state like the poll on air, so the stream renderer, the
 * studio program view and the recording draw the same card. StreamYard's and
 * Restream's "show comment on screen": a lower-third card with the
 * commenter's name and where they wrote from. Clean feed hides it like every
 * other overlay; the saved scene never keeps it.
 */

export type ChatAirPlatform = 'youtube' | 'twitch' | 'facebook' | 'kick' | 'cue';
export interface ChatAirCard { id: string; platform: ChatAirPlatform; author: string; text: string }

const PLATFORMS: ReadonlyArray<string> = ['youtube', 'twitch', 'facebook', 'kick', 'cue'];
export const CHAT_AIR_SOURCE: Record<ChatAirPlatform, string> = { youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', kick: 'Kick', cue: 'Live chat' };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** The card from the show state, or null when there is none or it is malformed. */
export function readChatCard(raw: unknown): ChatAirCard | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || !PLATFORMS.includes(String(raw.platform))) return null;
  const text = str(raw.text, 300);
  if (!text) return null;
  return { id: raw.id.slice(0, 32), platform: raw.platform as ChatAirPlatform, author: str(raw.author, 40) || 'Viewer', text };
}

const LOOK = { color: '#ffffff', accent: '@accent', background: '#0A0A0Acc', size: 2.2 };

/**
 * The layer to draw: bottom left, lifted above a fired lower third and above
 * a question card on air, so nothing is drawn over something else.
 */
export function chatLayers(raw: unknown, below: { lowerThird: boolean; question: boolean }): Layer[] {
  const card = readChatCard(raw);
  if (!card) return [];
  const y = below.question ? 48 : below.lowerThird ? 54 : 72;
  return [{
    id: `show-chat-${card.id}`, type: 'widget', name: 'chat', x: 4, y, w: 52, h: 17, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 },
    opacity: 1, radius: 0, visible: true, locked: true, props: { ...LOOK, kind: 'chat', data: JSON.stringify(card), enter: true },
  }];
}

/** The card a widget layer carries (props.data), for the renderer. */
export function chatOfLayer(p: Layer['props']): ChatAirCard | null {
  try { return readChatCard(JSON.parse(String(p.data ?? ''))); } catch { return null; }
}
