import type { Brand } from '../stage/brand';
import type { Scene } from '../stage/scene';
import type { StingerArt } from './art';
import type { ImportedPack, PackVersion } from './imported';
import { importedPack } from './importedScenes';
import { PACK_SLOTS, type PackCategory, type PackField, type PackPalette, type PackSlot, type ShowPack } from './types';

/**
 * Packs made in Cue's theme builder (docs/THEME_PACKS.md 13): private to the
 * workspace, code-free, stored by the server (backend utils/packBuild.ts).
 * In the browser each one becomes an ordinary `ShowPack`, so the gallery
 * preview, "Use", the Look tab (palettes, words, "Update to x.y.z") and the
 * Show panel presets treat it like one of Cue's own packs. The server builds
 * every restyle from its stored manifest; nothing here is trusted by it.
 * The workspace's packs are registered once loaded (lib/packs/useWorkspacePacks.ts)
 * and found by id through `packById` (lib/packs/index.ts).
 */

export interface BuiltManifest {
  base: string;
  category: PackCategory;
  mood: string;
  brand: Omit<Brand, 'id'>;
  palettes: PackPalette[];
  fields: PackField[];
  scenes: Scene[];
  stinger: { art?: StingerArt; file?: string; ms: number; cutAt: number };
  presets: ShowPack['presets'];
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** A version of a built pack as a ShowPack (its scenes and stinger at that version's own files). */
export function builtPack(v: PackVersion): ShowPack | null {
  const b = v.manifest.build;
  if (!b || b.scenes.length < PACK_SLOTS.length) return null;
  const scenes = (): Record<PackSlot, Scene> => Object.fromEntries(PACK_SLOTS.map((slot, i) => [slot, clone(b.scenes.find((s) => s.pack?.slot === slot) ?? b.scenes[i])])) as Record<PackSlot, Scene>;
  const stinger = b.stinger.file ? { src: `@pack/${v.key}/${b.stinger.file}`, ms: b.stinger.ms, cutAt: b.stinger.cutAt } : { art: b.stinger.art, ms: b.stinger.ms, cutAt: b.stinger.cutAt };
  return {
    id: v.manifest.id, name: v.manifest.name, version: v.version, mood: b.mood || 'Made in Cue for this workspace.', forWho: 'Made in Cue, private to this workspace',
    category: b.category, legal: v.manifest.legal, brand: { ...b.brand, pack: v.manifest.id }, palettes: b.palettes, scenes, stinger, presets: b.presets, fields: b.fields,
  };
}

export interface BuiltEntry { pack: ShowPack; packId: string; versionId: string; sourceSetupId?: string; status: ImportedPack['status']; versions: PackVersion[]; kind: 'built' | 'imported' }
const registry = new Map<string, BuiltEntry>();
/** The Show panel's packs: the session's setup workspace's (backend GET /api/sessions/:id/packs), found before the viewer's own. */
const sessionRegistry = new Map<string, BuiltEntry>();

/** A version as a ShowPack: a builder pack's own, or an imported pack's screens (lib/packs/imported.ts). */
const asShowPack = (v: PackVersion): ShowPack | null => builtPack(v) ?? importedPack(v);

function fill(into: Map<string, BuiltEntry>, packs: ImportedPack[]): void {
  into.clear();
  for (const p of packs) {
    const v = p.versions.find((x) => x.id === p.latest) ?? p.versions.find((x) => x.status === 'active');
    const pack = v ? asShowPack(v) : null;
    if (v && pack) into.set(p.slug, { pack, packId: p.id, versionId: v.id, sourceSetupId: p.sourceSetupId, status: p.status, versions: p.versions, kind: p.kind === 'built' ? 'built' : 'imported' });
  }
}

/** The workspace's built and imported packs at their latest version, by pack id. Replaces what was there. */
export function registerBuilt(packs: ImportedPack[]): void { fill(registry, packs); }
/** The session's setup workspace's packs (a producer from another account sees the host's). */
export function registerSessionPacks(packs: ImportedPack[]): void { fill(sessionRegistry, packs); }

export const builtEntry = (id: string | undefined): BuiltEntry | undefined => (id ? sessionRegistry.get(id) ?? registry.get(id) : undefined);
/** The viewer's own workspace packs, made in the builder (`built`) or imported. */
export const builtEntries = (kind?: BuiltEntry['kind']): BuiltEntry[] => [...registry.values()].filter((e) => !kind || e.kind === kind);
/** The packs the Show panel offers: the session's when loaded, else the viewer's own. */
export const sessionEntries = (): BuiltEntry[] => [...(sessionRegistry.size ? sessionRegistry : registry).values()];

/** A built or imported pack at one of its versions (the one a setup uses), or undefined. */
export function builtAt(id: string | undefined, version: string | undefined): ShowPack | undefined {
  const v = builtEntry(id)?.versions.find((x) => x.version === version && x.status === 'active');
  return v ? asShowPack(v) ?? undefined : undefined;
}
