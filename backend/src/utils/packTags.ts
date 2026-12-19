/**
 * Show pack tags on saved scenes (docs/THEME_PACKS.md section 4): which pack
 * slot a scene came from, and which of its layers the pack owns. A restyle or
 * a pack update replaces only pack-owned layers; a layer the creator moved
 * (`edited`) or deleted (`removed`) is detached from pack updates.
 * Mirrors frontend lib/packs/types.ts (ScenePackTag, LayerPackTag).
 */

export interface ScenePackTag { id: string; slot: string; version: string; removed?: string[] }
export interface LayerPackTag { key: string; edited?: boolean }

const PACK_ID = /^[a-z0-9-]{1,40}$/;
const SLOT = /^[a-zA-Z]{1,20}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const KEY = /^[^\u0000-\u001f]{1,64}$/;

export function scenePackTag(raw: unknown): ScenePackTag | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  if (!PACK_ID.test(String(t.id)) || !SLOT.test(String(t.slot)) || !VERSION.test(String(t.version))) return undefined;
  const removed = Array.isArray(t.removed) ? t.removed.filter((k): k is string => typeof k === 'string' && KEY.test(k)).slice(0, 40) : [];
  return { id: String(t.id), slot: String(t.slot), version: String(t.version), ...(removed.length ? { removed } : {}) };
}

export function layerPackTag(raw: unknown): LayerPackTag | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  if (typeof t.key !== 'string' || !KEY.test(t.key)) return undefined;
  return { key: t.key, ...(t.edited === true ? { edited: true } : {}) };
}

/** A layer the pack still owns: tagged and not moved by the creator. */
export const packOwned = (l: { pack?: LayerPackTag }): boolean => Boolean(l.pack && !l.pack.edited);
