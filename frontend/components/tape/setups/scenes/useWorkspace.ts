'use client';

import { useRef, useState } from 'react';
import { newId, newLayer, type Layer, type LayerType, type Scene } from '@/lib/stage/scene';
import type { MenuCommand } from './ContextMenu';
import { blankScene, type SceneTemplate } from './templates';
import { widgetStart, type SourceKind } from './sources';
import { transform, type TransformAction } from './transform';
import { cloneLayer, editScene, patchLayer, useSceneDoc } from './useSceneDoc';

/** Editor state and every action on scenes and sources, shared by the panels, canvas, menu and keys. */

export type Keys = { undo: () => void; redo: () => void; remove: () => void; duplicate: () => void; copy: () => void; paste: () => void; nudge: (dx: number, dy: number) => void };

function reorder(ls: Layer[], id: string, c: 'front' | 'forward' | 'backward' | 'back'): Layer[] {
  const i = ls.findIndex((l) => l.id === id);
  if (i < 0) return ls;
  const out = [...ls];
  const [l] = out.splice(i, 1);
  const to = c === 'front' ? out.length : c === 'back' ? 0 : Math.max(0, Math.min(out.length, i + (c === 'forward' ? 1 : -1)));
  out.splice(to, 0, l);
  return out;
}

function useSceneOps(doc: ReturnType<typeof useSceneDoc>, scene: Scene | undefined, pickScene: (id: string) => void) {
  return {
    add: () => { const s = blankScene(doc.scenes.length + 1); doc.commit([...doc.scenes, s]); pickScene(s.id); },
    template: (t: SceneTemplate) => { const added = t.scenes(); doc.commit([...doc.scenes, ...added]); pickScene(added[0].id); },
    rename: (id: string, name: string) => doc.commit(editScene(doc.scenes, id, (s) => ({ ...s, name }))),
    reorder: (next: Scene[]) => doc.preview(next),
    duplicate: (id: string) => { const src = doc.scenes.find((s) => s.id === id)!; const s: Scene = { id: newId(), name: `${src.name} copy`, layers: src.layers.map((l) => ({ ...cloneLayer(l), name: l.name, x: l.x, y: l.y })) }; doc.commit([...doc.scenes, s]); pickScene(s.id); },
    remove: (id: string) => { const rest = doc.scenes.filter((s) => s.id !== id); doc.commit(rest); if (id === scene?.id) pickScene(rest[0].id); },
  };
}

export function useWorkspace(setupId: string, initial: Scene[], firstScene?: string) {
  const doc = useSceneDoc(setupId, initial);
  const [sceneId, setSceneId] = useState(initial.some((s) => s.id === firstScene) ? firstScene! : initial[0]?.id ?? '');
  const [selected, setSelected] = useState<string | null>(null);
  const clipboard = useRef<Layer | null>(null);
  const [, setClip] = useState(0);
  const scene = doc.scenes.find((s) => s.id === sceneId) ?? doc.scenes[0];
  const layer = scene?.layers.find((l) => l.id === selected) ?? null;
  const find = (id: string) => scene.layers.find((l) => l.id === id);
  const editLayers = (fn: (layers: Layer[]) => Layer[]) => doc.commit(editScene(doc.scenes, scene.id, (s) => ({ ...s, layers: fn(s.layers) })));
  const patch = (id: string, p: Partial<Layer>) => doc.commit(patchLayer(doc.scenes, scene.id, id, p));
  const addLayer = (l: Layer) => { editLayers((ls) => [...ls, l]); setSelected(l.id); };
  const pickScene = (id: string) => {
    setSceneId(id); setSelected(null);
    const url = new URL(window.location.href); url.searchParams.set('scene', id); window.history.replaceState(null, '', url);
  };
  const layerOps = {
    add: (type: LayerType, name?: string) => addLayer(newLayer(type, name ? { name } : {})),
    /** From the catalogue: the kind's preset props (a widget's kind, a platform widget's name) on top of the type's. */
    addKind: (k: SourceKind, name: string) => {
      const base = newLayer(k.type);
      const start = k.type === 'widget' ? widgetStart(String(k.props?.kind)) : {};
      addLayer({ ...base, ...start, name, props: { ...base.props, ...(k.props ?? {}), ...(start.props ?? {}) } });
    },
    reuse: (l: Layer) => addLayer({ ...cloneLayer(l), name: l.name, x: l.x, y: l.y }),
    toggle: (id: string, k: 'visible' | 'locked') => patch(id, { [k]: !find(id)![k] }),
    rename: (id: string, name: string) => patch(id, { name }),
    reorder: (ls: Layer[]) => doc.preview(editScene(doc.scenes, scene.id, (s) => ({ ...s, layers: ls }))),
    duplicate: (id: string) => addLayer(cloneLayer(find(id)!)),
    remove: (id: string) => { editLayers((ls) => ls.filter((l) => l.id !== id)); if (selected === id) setSelected(null); },
    copy: (id: string) => { clipboard.current = find(id) ?? null; setClip((n) => n + 1); },
    paste: () => { const c = clipboard.current; if (c) addLayer({ ...cloneLayer(c), name: c.name, x: c.x, y: c.y }); },
  };
  const command = (c: MenuCommand, id: string | null) => {
    if (c === 'paste') return layerOps.paste();
    const l = id ? find(id) : null;
    if (!l) return;
    if (c.startsWith('t:')) { if (!l.locked) patch(l.id, transform(l, c.slice(2) as TransformAction)); return; }
    if (c === 'copy') layerOps.copy(l.id);
    else if (c === 'duplicate') layerOps.duplicate(l.id);
    else if (c === 'remove') layerOps.remove(l.id);
    else if (c === 'visible' || c === 'locked') layerOps.toggle(l.id, c);
    else if (c === 'rename') window.setTimeout(() => document.querySelector<HTMLInputElement>('input[aria-label="Source name"]')?.select(), 0);
    else if (c === 'front' || c === 'forward' || c === 'backward' || c === 'back') editLayers((ls) => reorder(ls, l.id, c));
  };
  const keys: Keys = {
    undo: doc.undo, redo: doc.redo,
    remove: () => { if (layer) layerOps.remove(layer.id); },
    duplicate: () => { if (layer) layerOps.duplicate(layer.id); },
    copy: () => { if (layer) layerOps.copy(layer.id); },
    paste: layerOps.paste,
    nudge: (dx, dy) => { if (layer && !layer.locked) patch(layer.id, { x: layer.x + dx, y: layer.y + dy }); },
  };
  const sceneOps = useSceneOps(doc, scene, pickScene);
  return { doc, scene, layer, selected, setSelected, pickScene, layerOps, sceneOps, keys, command, canPaste: clipboard.current !== null, find };
}
