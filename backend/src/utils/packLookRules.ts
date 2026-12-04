import type { Layer, Scene } from './sceneSchema';
import type { BrandKit } from './brandSchema';
import { packOwned } from './packTags';

/**
 * Rules for changing a setup's look (docs/THEME_PACKS.md section 4): a pack
 * restyle, a palette, fonts or words. The browser computes the new scenes
 * from the pack manifest (built-in packs live in frontend lib/packs); the
 * server only accepts a change that touches pack-owned parts, so a producer
 * on the Show panel can restyle the host's setup but never edit or drop the
 * creator's own scenes and layers.
 */

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The creator's layer is unchanged. Its pack tag may only be dropped (a layer
 * they moved stops naming the old pack when the setup changes pack), never
 * added or changed, so a look change can never turn it into a pack layer.
 */
function sameOwnLayer(before: Layer, after: Layer | undefined): boolean {
  if (!after) return false;
  const { pack: tagBefore, ...restBefore } = before;
  const { pack: tagAfter, ...restAfter } = after;
  return same(restBefore, restAfter) && (tagAfter === undefined || same(tagAfter, tagBefore));
}

/** Why this change is more than a look change, or null when it only restyles pack-owned parts. */
export function lookChangeProblem(before: Scene[], after: Scene[]): string | null {
  const next = new Map(after.map((s) => [s.id, s]));
  for (const s of before) {
    const n = next.get(s.id);
    if (!n) return `A look change cannot remove the scene "${s.name}".`;
    if (n.name !== s.name || (n.hotkey ?? '') !== (s.hotkey ?? '')) return `A look change cannot rename "${s.name}" or change its key.`;
    const layers = new Map(n.layers.map((l) => [l.id, l]));
    // Under another pack, every layer of the old pack may go, the ones the creator moved too.
    const packChanged = Boolean(s.pack && n.pack && s.pack.id !== n.pack.id);
    for (const l of s.layers) {
      if (packOwned(l) || (packChanged && l.pack)) continue;
      if (!sameOwnLayer(l, layers.get(l.id))) return `A look change cannot change your own layer "${l.name}" in "${s.name}".`;
    }
    const had = new Set(s.layers.map((l) => l.id));
    const stray = n.layers.find((l: Layer) => !had.has(l.id) && !packOwned(l));
    if (stray) return `A look change can only add pack layers ("${stray.name}" is not one).`;
  }
  const known = new Set(before.map((s) => s.id));
  for (const s of after) {
    if (known.has(s.id)) continue;
    if (!s.pack || !s.layers.every(packOwned)) return `A look change can only add pack scenes ("${s.name}" is not one).`;
  }
  return null;
}

/** The scene pack ids, so a change of pack can be told from a palette or words change. */
const packsOf = (scenes: Scene[]): string => Array.from(new Set(scenes.map((s) => s.pack?.id ?? ''))).sort().join(',');

/** True when the change puts a different pack on any scene, or brings a brand of another pack. */
export function isPackSwitch(before: { scenes: Scene[]; brand: BrandKit | null }, after: { scenes: Scene[]; brand: BrandKit }): boolean {
  const beforeIds = new Map(before.scenes.map((s) => [s.id, s.pack?.id ?? '']));
  const sceneSwitch = after.scenes.some((s) => beforeIds.has(s.id) && beforeIds.get(s.id) !== (s.pack?.id ?? ''));
  return sceneSwitch || (before.brand?.pack ?? '') !== (after.brand.pack ?? '') || packsOf(before.scenes) !== packsOf(after.scenes);
}

/**
 * The brand to store: the look's tokens (colours, fonts, name tags, frame,
 * graphics, pack) over the current kit. With `keepIdentity` (the Show panel)
 * the creator's name, logo and handles always stay; the Setups Look tab may
 * set the logo too.
 */
export function mergeLookBrand(current: BrandKit | null, incoming: BrandKit, keepIdentity: boolean): BrandKit {
  if (!current) return incoming;
  const identity = keepIdentity
    ? { name: current.pack === incoming.pack ? current.name : incoming.name, logo: current.logo, handles: current.handles }
    : { name: current.pack === incoming.pack ? current.name : incoming.name, logo: incoming.logo, handles: current.handles };
  return { ...incoming, ...identity };
}

/**
 * Whether the setup's brand kit is changed in place or a new kit is made:
 * a kit made from a pack is reused when only this setup uses it, or when the
 * pack stays the same (a palette shared by sister setups follows, as any brand
 * save does). A plain kit, or a shared one under a new pack, is left alone.
 */
export function reuseBrand(current: { pack?: string } | null, usedByOthers: boolean, incomingPack: string | undefined): boolean {
  if (!current?.pack) return false;
  return !usedByOthers || current.pack === incomingPack;
}
