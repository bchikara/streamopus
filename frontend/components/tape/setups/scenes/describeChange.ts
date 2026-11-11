import type { Layer, Scene } from '@/lib/stage/scene';

/** A short name for an edit, for "Undo Move Webcam" (OBS and Figma name their undo steps). */

function layerChange(a: Layer, b: Layer): string | null {
  if (a.name !== b.name) return 'Rename';
  if (a.visible !== b.visible) return b.visible ? 'Show' : 'Hide';
  if (a.locked !== b.locked) return b.locked ? 'Lock' : 'Unlock';
  if (JSON.stringify(a.crop) !== JSON.stringify(b.crop)) return 'Crop';
  if (a.w !== b.w || a.h !== b.h) return 'Resize';
  if (a.x !== b.x || a.y !== b.y) return 'Move';
  if (a.rotation !== b.rotation || a.flipH !== b.flipH || a.flipV !== b.flipV) return 'Transform';
  if (a.volume !== b.volume || a.muted !== b.muted) return 'Change volume of';
  if (a.opacity !== b.opacity || a.radius !== b.radius || JSON.stringify(a.props) !== JSON.stringify(b.props)) return 'Edit';
  return null;
}

const many = (verb: string, names: string[]) => (names.length === 1 ? `${verb} ${names[0]}` : `${verb} ${names.length} sources`);

export function describeChange(prev: Scene[], next: Scene[]): string {
  if (next.length > prev.length) return `Add scene ${next.find((s) => !prev.some((p) => p.id === s.id))?.name ?? ''}`.trim();
  if (next.length < prev.length) return `Delete scene ${prev.find((s) => !next.some((n) => n.id === s.id))?.name ?? ''}`.trim();
  if (prev.some((s, i) => s.id !== next[i].id)) return 'Reorder scenes';
  for (let i = 0; i < next.length; i++) {
    const a = prev[i], b = next[i];
    if (a === b) continue;
    if (a.name !== b.name) return `Rename scene ${b.name}`;
    const added = b.layers.filter((l) => !a.layers.some((x) => x.id === l.id));
    if (added.length) return many('Add', added.map((l) => l.name));
    const removed = a.layers.filter((l) => !b.layers.some((x) => x.id === l.id));
    if (removed.length) return many('Remove', removed.map((l) => l.name));
    if (a.layers.some((l, j) => l.id !== b.layers[j]?.id)) return 'Reorder sources';
    const changed = b.layers.map((l) => { const o = a.layers.find((x) => x.id === l.id)!; return { l, verb: layerChange(o, l) }; }).filter((c) => c.verb);
    if (changed.length) return many(changed[0].verb!, changed.map((c) => c.l.name));
  }
  return 'Edit';
}
