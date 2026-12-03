import type { IncomingChat } from './types';

/**
 * Watch page chat on its way into Stream chat (pure: registry.ts and the
 * socket forwarder use it; cueBridge.ts has the parts that read the database).
 * A line keeps its stored id (models/AudienceMessage.ts) as the platform id,
 * so a hide on either side finds the same line on the other.
 */

export interface CueLine { id: string; name: string; text: string; at: number }

/** A line from the watch page, or a hide/unhide of one, on its way to the leading hub. */
export type CueEvent =
  | { type: 'line'; line: CueLine }
  | { type: 'hidden'; id: string; hidden: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const lineId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);

/** A forwarded event as another instance sent it; anything malformed is null. */
export function parseCueEvent(raw: unknown): CueEvent | null {
  if (!isObj(raw)) return null;
  if (raw.type === 'hidden') return lineId(raw.id) && typeof raw.hidden === 'boolean' ? { type: 'hidden', id: raw.id, hidden: raw.hidden } : null;
  if (raw.type !== 'line' || !isObj(raw.line)) return null;
  const { id, name, text, at } = raw.line;
  if (!lineId(id) || typeof name !== 'string' || typeof text !== 'string' || typeof at !== 'number') return null;
  return { type: 'line', line: { id, name, text, at } };
}

export const cueIncoming = (l: CueLine): IncomingChat =>
  ({ platform: 'cue', externalId: l.id, author: l.name, text: l.text, at: l.at });

