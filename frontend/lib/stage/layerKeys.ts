import type { Layer } from './scene';

/**
 * The React key of each drawn layer (components/stage/LayerStage.tsx).
 *
 * A layer that shows live media is keyed by what it shows, not by its id: a
 * camera or screen/window capture by its source key, the people grid, a
 * person slot by who it is bound to, a shared screen by which share, a
 * browser source by its address. Switching to another scene that shows the
 * same camera (or people, or page) then keeps the same <video> or <iframe>
 * element, moved and resized in place, instead of a new one that starts
 * black or loads the page again (owner bug 2026-12-20, scene edits reloaded
 * the stage). OBS does the same: a source on two scenes keeps running.
 * Everything else is keyed by its layer id. Two layers showing the same
 * thing in one scene get `#2`, `#3` in drawing order, so keys stay unique.
 *
 * `sourceKey` is lib/stage/scene.ts sourceKey (passed in so this file stays
 * free of imports and runs in the node checks).
 */
export function layerKeys(layers: readonly Layer[], sourceKey: (l: Layer) => string | null): string[] {
  const seen = new Map<string, number>();
  return layers.map((l) => {
    const base = mediaKey(l, sourceKey) ?? `id:${l.id}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

function mediaKey(l: Layer, sourceKey: (l: Layer) => string | null): string | null {
  const p = l.props;
  switch (l.type) {
    case 'camera': case 'display': { const k = sourceKey(l); return k ? `src:${k}` : null; }
    case 'grid': return 'people';
    case 'person': return p.bind ? `person:${String(p.bind)}` : null;
    case 'screen': return `screen:${Math.max(0, Math.round(Number(p.pick) || 0))}`;
    case 'web': return p.url ? `web:${p.embed ? 'embed:' : ''}${String(p.url)}:${String(p.sound ?? '')}` : null;
    default: return null;
  }
}
