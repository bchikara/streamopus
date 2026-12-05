import type { Layer, Scene } from './sceneSchema';
import type { PackManifest } from './packRestyle';

/**
 * Tags for setups made with "Use" from an imported pack before the server
 * built them (docs/THEME_PACKS.md 15): their scenes carried no pack tag, so a
 * change of pack added the new pack's scenes beside them. A scene is tagged
 * only when it is exactly what "Use" made: its id `pack-<slot>`, one theme
 * layer `pack-<slot>` whose key is a version of an imported pack that is on in
 * the setup's own workspace (the caller finds those), and that version's own
 * transition. Each layer that equals the server's layer of that name (ids, and
 * a palette of the pack's own, aside) becomes pack-owned; one of those names
 * that differs (moved, resized) is tagged `edited`, like a pack layer the
 * creator moved; every other layer stays the creator's. Nothing visible
 * changes: only tags are added, and the look rules (utils/packLookRules.ts)
 * check every later look change against the stored version. Pure.
 */

export interface UseVersion { slug: string; key: string; pack: PackManifest }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The layer as compared: no id or tag, and a palette of the pack's own left out. */
function shape(l: Layer, pack: PackManifest): string {
  const props = { ...l.props };
  if (l.type === 'theme' && pack.palettes.some((p) => p.id === props.palette)) delete props.palette;
  return JSON.stringify({ ...l, id: '', pack: undefined, props });
}

/** The theme layer "Use" made in this scene, and the version it names, or null. */
function useOf(s: Scene, versions: UseVersion[]): { v: UseVersion; slot: string; ref: Scene } | null {
  if (s.pack) return null;
  const themes = s.layers.filter((l) => l.type === 'theme');
  if (themes.length !== 1) return null;
  const slot = String(themes[0].props.slot);
  if (s.id !== `pack-${slot}` || themes[0].id !== `pack-${slot}`) return null;
  const v = versions.find((x) => x.key === themes[0].props.key);
  const ref = v?.pack.scenes.find((x) => x.pack?.slot === slot);
  if (!v || !ref || !same(s.transition, ref.transition)) return null;
  return { v, slot, ref };
}

function tagScene(s: Scene, v: UseVersion, slot: string, ref: Scene): Scene {
  const used = new Set<string>();
  const layers = s.layers.map((l) => {
    if (l.pack) return l;
    const r = ref.layers.find((x) => x.name === l.name && x.type === l.type && !used.has(x.pack!.key));
    if (!r) return l;
    used.add(r.pack!.key);
    return { ...l, pack: shape(l, v.pack) === shape(r, v.pack) ? { key: r.pack!.key } : { key: r.pack!.key, edited: true } };
  });
  return { ...s, layers, pack: { id: v.slug, slot, version: v.pack.version } };
}

/** Theme layer keys of scenes that may need tags (cheap test before any database read). */
export function untaggedThemeKeys(scenes: Scene[]): string[] {
  return [...new Set(scenes.filter((s) => !s.pack).flatMap((s) => s.layers.filter((l) => l.type === 'theme').map((l) => String(l.props.key))).filter((k) => /^[0-9a-f]{32}$/.test(k)))];
}

/** The scenes with "Use" scenes tagged, or null when none needed it. One scene per pack slot. */
export function tagUseScenes(scenes: Scene[], versions: UseVersion[]): { scenes: Scene[]; slugs: string[] } | null {
  const taken = new Set(scenes.filter((s) => s.pack).map((s) => `${s.pack!.id}/${s.pack!.slot}`));
  const slugs = new Set<string>();
  let changed = false;
  const out = scenes.map((s) => {
    const found = useOf(s, versions);
    if (!found || taken.has(`${found.v.slug}/${found.slot}`)) return s;
    taken.add(`${found.v.slug}/${found.slot}`);
    slugs.add(found.v.slug);
    changed = true;
    return tagScene(s, found.v, found.slot, found.ref);
  });
  return changed ? { scenes: out, slugs: [...slugs] } : null;
}
