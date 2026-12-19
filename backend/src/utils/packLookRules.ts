import type { Layer, Scene } from './sceneSchema';
import type { BrandKit } from './brandSchema';
import { packOwned } from './packTags';
import { packManifest, type LookIntent, type PackManifest } from './packRestyle';

/**
 * Rules for changing a setup's look (docs/THEME_PACKS.md section 11). The
 * server builds the new scenes itself from Cue's pack manifests
 * (utils/packRestyle.ts); this is the check every result must pass before it
 * is saved, so even a bug in the restyle cannot let a request edit the
 * creator's own work or add something that is not the pack's:
 * - scenes not made from a pack are byte for byte unchanged (layers,
 *   transition, 9:16 and 1:1 placement, nested scenes, tags); a scene of a
 *   pack the workspace no longer has (removed or turned off) counts as the
 *   creator's own while unchanged (docs/THEME_PACKS.md 17);
 * - in a pack scene, every layer the pack owns is exactly the manifest's
 *   layer for that pack, slot and key (only its id and the pack's field words
 *   may differ), the transition is the pack's own stinger, and every other
 *   layer is unchanged (the old pack's layers may go when the pack changes);
 * - 9:16 and 1:1 placement may change only for pack-owned layers;
 * - an added scene is a pack scene made only of manifest layers.
 */

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Finds a pack's manifest by id (and version, for a workspace's own built packs): Cue's packs, or the setup's workspace packs made in the builder (services/packs/packFinder.ts). */
export type FindPack = (id: unknown, version?: string) => PackManifest | undefined;
const builtinOnly: FindPack = (id) => packManifest(id);
const PLACEMENTS = ['vertical', 'square'] as const;

/** A pack-owned layer as the manifest has it, with the field words it may carry left out. */
function manifestShape(l: Layer, scene: Scene, find: FindPack): string | null {
  const pack = find(scene.pack?.id, scene.pack?.version);
  const ref = pack?.scenes.find((x) => x.pack?.slot === scene.pack?.slot)?.layers.find((x) => x.pack?.key === l.pack?.key);
  if (!pack || !ref) return null;
  const words = new Set<string>(pack.fields.flatMap((f) => f.targets.filter((t) => t.slot === scene.pack?.slot && t.layer === l.pack?.key).map((t) => t.prop)));
  // An imported pack's theme layer may name any one of the pack's own palettes (utils/packImported.ts).
  if (pack.themePalettes && l.type === 'theme' && ref.type === 'theme') {
    if (l.props.palette !== ref.props.palette && !pack.palettes.some((p) => p.id === l.props.palette)) return null;
    words.add('palette');
  }
  const strip = (x: Layer) => JSON.stringify({ ...x, id: '', props: Object.fromEntries(Object.entries(x.props).filter(([k]) => !words.has(k))) });
  return strip(ref) === strip(l) ? strip(l) : null;
}

function packSceneProblem(n: Scene, find: FindPack): string | null {
  const pack = find(n.pack?.id, n.pack?.version);
  const ref = pack?.scenes.find((x) => x.pack?.slot === n.pack?.slot);
  if (!pack || !ref || n.pack?.version !== pack.version) return `"${n.name}" names a pack Cue does not have.`;
  if (!same(n.transition, ref.transition)) return `"${n.name}" can only take ${pack.name}'s own transition.`;
  const bad = n.layers.find((l) => packOwned(l) && manifestShape(l, n, find) === null);
  return bad ? `"${bad.name}" in "${n.name}" is not ${pack.name}'s layer.` : null;
}

function placementProblem(s: Scene, n: Scene): string | null {
  const owned = new Set([...s.layers, ...n.layers].filter(packOwned).map((l) => l.id));
  for (const k of PLACEMENTS) {
    const ids = new Set([...Object.keys(s[k] ?? {}), ...Object.keys(n[k] ?? {})]);
    for (const id of ids) if (!owned.has(id) && !same(s[k]?.[id], n[k]?.[id])) return `A look change cannot move your own layers in "${s.name}".`;
  }
  return null;
}

function existingSceneProblem(s: Scene, n: Scene, find: FindPack): string | null {
  if (n.name !== s.name || (n.hotkey ?? '') !== (s.hotkey ?? '')) return `A look change cannot rename "${s.name}" or change its key.`;
  if (!same(s.nested, n.nested)) return `A look change cannot change what "${s.name}" shows inside it.`;
  // Not a pack scene: nothing about it may change.
  if (!s.pack) return same(s, n) ? null : `A look change cannot change "${s.name}", which is not a pack scene.`;
  // A scene of a pack this workspace no longer has (removed or turned off) is the creator's own while it stays as it is:
  // left untouched, it passes; a change that restyles it with a pack Cue has is checked like any pack scene below.
  if (!find(s.pack.id, s.pack.version) && same(s, n)) return null;
  if (!n.pack) return `A look change cannot take "${s.name}" out of its pack.`;
  const packChanged = s.pack.id !== n.pack.id;
  const layers = new Map(n.layers.map((l) => [l.id, l]));
  for (const l of s.layers) {
    // Pack-owned layers are rebuilt; under another pack the old pack's moved layers may go too.
    if (packOwned(l) || (packChanged && l.pack)) continue;
    if (!same(layers.get(l.id), l)) return `A look change cannot change your own layer "${l.name}" in "${s.name}".`;
  }
  const had = new Set(s.layers.map((l) => l.id));
  const stray = n.layers.find((l) => !had.has(l.id) && !packOwned(l));
  if (stray) return `A look change can only add pack layers ("${stray.name}" is not one).`;
  return placementProblem(s, n) ?? packSceneProblem(n, find);
}

/** Why this change is more than a look change, or null when it only restyles with Cue's own pack parts. */
export function lookChangeProblem(before: Scene[], after: Scene[], find: FindPack = builtinOnly): string | null {
  const next = new Map(after.map((s) => [s.id, s]));
  for (const s of before) {
    const n = next.get(s.id);
    if (!n) return `A look change cannot remove the scene "${s.name}".`;
    const problem = existingSceneProblem(s, n, find);
    if (problem) return problem;
  }
  const known = new Set(before.map((s) => s.id));
  for (const s of after) {
    if (known.has(s.id)) continue;
    if (!s.pack || !s.layers.every(packOwned) || s.vertical || s.square || s.nested) return `A look change can only add pack scenes ("${s.name}" is not one).`;
    const problem = packSceneProblem(s, find);
    if (problem) return problem;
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
 * Whether the setup's brand kit is changed in place or a new kit is made:
 * a kit made from a pack is reused when only this setup uses it, or when the
 * pack stays the same (a palette shared by sister setups follows, as any brand
 * save does). A plain kit, or a shared one under a new pack, is left alone.
 */
export function reuseBrand(current: { pack?: string } | null, usedByOthers: boolean, incomingPack: string | undefined): boolean {
  if (!current?.pack) return false;
  return !usedByOthers || current.pack === incomingPack;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;

/** The request read as an intent against a built-in pack, or why it cannot be. */
export function readIntent(body: unknown, find: FindPack = builtinOnly): { intent: LookIntent; pack: PackManifest } | string {
  const b = isObj(body) ? body : {};
  const mode = b.mode === 'change' || b.mode === 'update' || b.mode === 'tune' ? b.mode : null;
  const pack = find(b.packId);
  if (!mode || !pack) return 'Pick one of Cue\'s show packs.';
  if (typeof b.version === 'string' && b.version !== pack.version) return `Cue now has ${pack.name} ${pack.version}. Reload and try again.`;
  const intent: LookIntent = { mode, packId: pack.id };
  if (typeof b.palette === 'string') {
    if (!pack.palettes.some((p) => p.id === b.palette)) return `${pack.name} has no palette "${b.palette}".`;
    intent.palette = b.palette;
  }
  if (isObj(b.colors)) intent.colors = Object.fromEntries(Object.entries(b.colors).filter(([k, v]) => ['accent', 'primary', 'background', 'surface', 'text'].includes(k) && typeof v === 'string' && HEX.test(v)));
  if (isObj(b.fonts)) intent.fonts = { ...(typeof b.fonts.heading === 'string' ? { heading: b.fonts.heading } : {}), ...(typeof b.fonts.body === 'string' ? { body: b.fonts.body } : {}) };
  if (isObj(b.fields)) {
    const fields = b.fields;
    intent.fields = Object.fromEntries(pack.fields.filter((f) => typeof fields[f.key] === 'string').map((f) => [f.key, String(fields[f.key]).replace(/[\u0000-\u001f]/g, ' ').slice(0, f.max)]));
  }
  if (typeof b.logo === 'string') intent.logo = b.logo;
  const brandName = typeof b.brandName === 'string' ? b.brandName.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) : '';
  if (brandName) intent.brandName = brandName;
  return { intent, pack };
}
