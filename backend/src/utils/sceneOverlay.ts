import type { Layer, Placement, Scene } from './sceneSchema';
import { LAYOUT_PROPS, WORD_AND_COLOUR_PROPS } from './producerSceneRules';

/**
 * A producer's scene edits kept for one session only (studio leftovers
 * 2026-12-05 #3). A producer without edit rights on the host's setup may
 * arrange and reword (utils/producerSceneRules.ts); those changes used to be
 * written into the host's saved setup, so later sessions picked them up. They
 * now live on the session as a patch: what moved, what was shown or hidden,
 * which words and colours changed, and the order of scenes and layers. The
 * patch is worked out on the server from the cleaned, allowed scenes and is
 * laid over the setup every time the session's stage is read, so a later edit
 * of the setup itself (a new layer, a new pack piece) still comes through and
 * the patch can never bring anything new in: it only carries the fields a
 * producer may change, by the ids that already exist.
 */

type Word = string | number | boolean;
export interface LayerPatch { x?: number; y?: number; w?: number; h?: number; visible?: boolean; words?: Record<string, Word | null>; edited?: boolean }
export interface ScenePatch { layers?: Record<string, LayerPatch>; order?: string[]; vertical?: Record<string, Placement> | null; square?: Record<string, Placement> | null }
export interface SceneOverlayPatch { scenes: Record<string, ScenePatch>; order?: string[] }

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id);

function layerPatch(before: Layer, after: Layer): LayerPatch | null {
  const out: LayerPatch = {};
  for (const k of LAYOUT_PROPS) if (before[k] !== after[k]) out[k] = after[k];
  if (before.visible !== after.visible) out.visible = after.visible;
  const words: Record<string, Word | null> = {};
  for (const k of WORD_AND_COLOUR_PROPS) if (!same(before.props[k], after.props[k])) words[k] = after.props[k] ?? null;
  if (Object.keys(words).length) out.words = words;
  if (Boolean(before.pack?.edited) !== Boolean(after.pack?.edited) && after.pack) out.edited = Boolean(after.pack.edited);
  return Object.keys(out).length ? out : null;
}

function scenePatch(before: Scene, after: Scene): ScenePatch | null {
  const out: ScenePatch = {};
  const layers: Record<string, LayerPatch> = {};
  for (const l of after.layers) {
    const was = before.layers.find((b) => b.id === l.id);
    const p = was ? layerPatch(was, l) : null;
    if (p) layers[l.id] = p;
  }
  if (Object.keys(layers).length) out.layers = layers;
  if (!same(ids(before.layers), ids(after.layers))) out.order = ids(after.layers);
  if (!same(before.vertical, after.vertical)) out.vertical = after.vertical ?? null;
  if (!same(before.square, after.square)) out.square = after.square ?? null;
  return Object.keys(out).length ? out : null;
}

/** The patch from the saved scenes to the producer's (both cleaned; the change already passed producerScenesAllowed). */
export function sceneOverlayOf(saved: Scene[], next: Scene[]): SceneOverlayPatch {
  const scenes: Record<string, ScenePatch> = {};
  for (const s of next) {
    const was = saved.find((b) => b.id === s.id);
    const p = was ? scenePatch(was, s) : null;
    if (p) scenes[s.id] = p;
  }
  return { scenes, ...(same(ids(saved), ids(next)) ? {} : { order: ids(next) }) };
}

/** Items in the patch's order; anything the patch does not name keeps its own place. */
function reorderBy<T extends { id: string }>(items: T[], order: unknown): T[] {
  if (!Array.isArray(order)) return items;
  const rank = new Map(order.filter((x): x is string => typeof x === 'string').map((id, i) => [id, i]));
  const slots = items.flatMap((x, i) => (rank.has(x.id) ? [i] : []));
  const moved = items.filter((x) => rank.has(x.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  const out = [...items];
  slots.forEach((slot, k) => { out[slot] = moved[k]; });
  return out;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const word = (v: unknown): v is Word => typeof v === 'string' || typeof v === 'boolean' || num(v);

function patchLayer(l: Layer, p: unknown): Layer {
  if (!isObj(p)) return l;
  const out: Layer = { ...l, props: { ...l.props } };
  for (const k of LAYOUT_PROPS) if (num(p[k])) out[k] = p[k] as number;
  if (typeof p.visible === 'boolean') out.visible = p.visible;
  if (isObj(p.words)) {
    for (const [k, v] of Object.entries(p.words)) {
      if (!(WORD_AND_COLOUR_PROPS as readonly string[]).includes(k)) continue;
      if (v === null) delete out.props[k];
      else if (word(v)) out.props[k] = typeof v === 'string' ? v.slice(0, 2000) : v;
    }
  }
  if (typeof p.edited === 'boolean' && out.pack) out.pack = { ...out.pack, edited: p.edited || undefined };
  return out;
}

const placements = (v: unknown): Record<string, Placement> | undefined | null => (v === null ? null : isObj(v) ? (v as Record<string, Placement>) : undefined);

function patchScene(s: Scene, p: unknown): Scene {
  if (!isObj(p)) return s;
  const layerPatches = isObj(p.layers) ? p.layers : {};
  const out: Scene = { ...s, layers: reorderBy(s.layers.map((l) => (Object.prototype.hasOwnProperty.call(layerPatches, l.id) ? patchLayer(l, layerPatches[l.id]) : l)), p.order) };
  for (const k of ['vertical', 'square'] as const) {
    const v = placements(p[k]);
    if (v === null) delete out[k];
    else if (v) out[k] = v;
  }
  return out;
}

/** The setup's scenes as this session shows them: the producer's patch laid over, matched by id. A missing or broken patch changes nothing. */
export function applySceneOverlay(base: Scene[], overlay: unknown): Scene[] {
  if (!isObj(overlay) || !isObj(overlay.scenes)) return base;
  const patches = overlay.scenes;
  return reorderBy(base.map((s) => (Object.prototype.hasOwnProperty.call(patches, s.id) ? patchScene(s, patches[s.id]) : s)), overlay.order);
}

/**
 * The revision the studio editor sees for a session with a patch: the setup's
 * own revision and the patch's, in one number, so a change to either one
 * since the editor loaded is a conflict (409), as in the Setups editor.
 */
export const OVERLAY_REV_SPAN = 1_000_000;
export const combinedRev = (setupRev: number, patchRev: number): number => setupRev * OVERLAY_REV_SPAN + (patchRev % OVERLAY_REV_SPAN);
