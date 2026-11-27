/**
 * Shapes of the small studio media-state events that are stored or relayed to
 * the whole room (security review 2026-11-25): a reaction is a short string,
 * an extra source has a bounded id and name and a known kind, and one person
 * keeps a bounded number of them.
 */

export const MAX_EXTRA_SOURCES = 8;

export function isReaction(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 16;
}

export interface ExtraSource { sourceId: string; sourceName: string; sourceType: 'video' | 'audio' }

export function extraSource(v: { sourceId?: unknown; sourceName?: unknown; sourceType?: unknown }): ExtraSource | null {
  const { sourceId, sourceName, sourceType } = v;
  if (typeof sourceId !== 'string' || !sourceId || sourceId.length > 128) return null;
  if (typeof sourceName !== 'string' || sourceName.length > 120) return null;
  if (sourceType !== 'video' && sourceType !== 'audio') return null;
  return { sourceId, sourceName, sourceType };
}
