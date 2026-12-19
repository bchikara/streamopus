'use client';

import { useMemo, useRef, useState } from 'react';
import { newId, newLayer, type Layer, type LayerType, type Scene } from '@/lib/stage/scene';
import type { MenuCommand } from './ContextMenu';
import { blankScene, type SceneTemplate } from './templates';
import { widgetStart, type SourceKind } from './sources';
import { transform, type TransformAction } from './transform';
import { cloneLayer, editScene, patchLayers, useSceneDoc } from './useSceneDoc';
import { CANVAS, canvasScene, fromCanvas, type CanvasFormat } from '@/lib/stage/vertical';

/** Editor state and every action on scenes and sources, shared by the panels, canvas, menu and keys. */

export type Keys = { undo: () => void; redo: () => void; remove: () => void; duplicate: () => void; copy: () => void; paste: () => void; nudge: (dx: number, dy: number) => void; selectAll: () => void; clear: () => void };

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
    update: (id: string, patch: Partial<Scene>) => doc.commit(editScene(doc.scenes, id, (s) => ({ ...s, ...patch }))),
    reorder: (next: Scene[]) => doc.preview(next),
    duplicate: (id: string) => { const src = doc.scenes.find((s) => s.id === id)!; const s: Scene = { id: newId(), name: `${src.name} copy`, layers: src.layers.map((l) => ({ ...cloneLayer(l), name: l.name, x: l.x, y: l.y })) }; doc.commit([...doc.scenes, s]); pickScene(s.id); },
    remove: (id: string) => { const rest = doc.scenes.filter((s) => s.id !== id); doc.commit(rest); if (id === scene?.id) pickScene(rest[0].id); },
  };
}

export type Align = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom' | 'hspace' | 'vspace';

/** Align to the selection's edges (or the canvas for one source), or spread three or more evenly (Figma, OBS). */
export function alignLayers(ls: Layer[], a: Align): Record<string, Partial<Layer>> {
  const out: Record<string, Partial<Layer>> = {};
  const one = ls.length === 1;
  const x0 = one ? 0 : Math.min(...ls.map((l) => l.x)), x1 = one ? 100 : Math.max(...ls.map((l) => l.x + l.w));
  const y0 = one ? 0 : Math.min(...ls.map((l) => l.y)), y1 = one ? 100 : Math.max(...ls.map((l) => l.y + l.h));
  if (a === 'hspace' || a === 'vspace') {
    const h = a === 'hspace';
    const sorted = [...ls].sort((p, q) => (h ? p.x - q.x : p.y - q.y));
    const span = (h ? x1 - x0 : y1 - y0) - sorted.reduce((t, l) => t + (h ? l.w : l.h), 0);
    const gap = span / Math.max(1, sorted.length - 1);
    let at = h ? x0 : y0;
    for (const l of sorted) { out[l.id] = h ? { x: at } : { y: at }; at += (h ? l.w : l.h) + gap; }
    return out;
  }
  for (const l of ls) {
    out[l.id] = a === 'left' ? { x: x0 } : a === 'right' ? { x: x1 - l.w } : a === 'hcenter' ? { x: (x0 + x1) / 2 - l.w / 2 }
      : a === 'top' ? { y: y0 } : a === 'bottom' ? { y: y1 - l.h } : { y: (y0 + y1) / 2 - l.h / 2 };
  }
  return out;
}

function useLayerOps(doc: ReturnType<typeof useSceneDoc>, scene: Scene, selected: string[], setSelected: (ids: string[]) => void) {
  const clipboard = useRef<Layer[]>([]);
  const [, setClip] = useState(0);
  const find = (id: string) => scene.layers.find((l) => l.id === id);
  const pick = (ids: string[]) => scene.layers.filter((l) => ids.includes(l.id));
  const editLayers = (fn: (layers: Layer[]) => Layer[]) => doc.commit(editScene(doc.scenes, scene.id, (s) => ({ ...s, layers: fn(s.layers) })));
  const patchMany = (p: Record<string, Partial<Layer>>) => doc.commit(patchLayers(doc.scenes, scene.id, p));
  const addLayers = (ls: Layer[]) => { if (!ls.length) return; editLayers((cur) => [...cur, ...ls]); setSelected(ls.map((l) => l.id)); };
  return {
    find, pick, editLayers, patchMany,
    canPaste: clipboard.current.length > 0,
    add: (type: LayerType, name?: string) => addLayers([newLayer(type, name ? { name } : {})]),
    /** From the catalogue: the kind's preset props (a widget's kind, a platform widget's name) on top of the type's; a design adds all its layers. */
    addKind: (k: SourceKind, name: string) => {
      if (k.layers) { addLayers(k.layers()); return; }
      const base = newLayer(k.type);
      const start = k.type === 'widget' ? widgetStart(String(k.props?.kind)) : {};
      addLayers([{ ...base, ...start, name, props: { ...base.props, ...(k.props ?? {}), ...(start.props ?? {}) } }]);
    },
    reuse: (l: Layer) => addLayers([{ ...cloneLayer(l), name: l.name, x: l.x, y: l.y }]),
    /** Eye or lock on several at once: all follow the first one's new state, like Figma. */
    toggle: (ids: string[], k: 'visible' | 'locked') => { const v = !find(ids[0])?.[k]; patchMany(Object.fromEntries(ids.map((id) => [id, { [k]: v }]))); },
    rename: (id: string, name: string) => patchMany({ [id]: { name } }),
    reorder: (ls: Layer[]) => doc.preview(editScene(doc.scenes, scene.id, (s) => ({ ...s, layers: ls }))),
    duplicate: (ids: string[]) => addLayers(pick(ids).map(cloneLayer)),
    remove: (ids: string[]) => { editLayers((ls) => ls.filter((l) => !ids.includes(l.id))); setSelected(selected.filter((x) => !ids.includes(x))); },
    copy: (ids: string[]) => { clipboard.current = pick(ids); setClip((n) => n + 1); },
    paste: () => addLayers(clipboard.current.map((c) => ({ ...cloneLayer(c), name: c.name, x: c.x, y: c.y }))),
    align: (ids: string[], a: Align) => patchMany(alignLayers(pick(ids).filter((l) => !l.locked), a)),
  };
}

/**
 * The document seen through one canvas. On 9:16 or 1:1 every scene shows
 * that canvas's layers, and edits are written back as per-layer overrides
 * (lib/stage/vertical.ts), so every tool (drag, align, nudge, transform,
 * inspector, undo) works on either canvas unchanged.
 */
function useCanvasDoc(real: ReturnType<typeof useSceneDoc>, format: CanvasFormat): ReturnType<typeof useSceneDoc> {
  const scenes = useMemo(() => (format === 'landscape' ? real.scenes : real.scenes.map((s) => canvasScene(s, format))), [real.scenes, format]);
  if (format === 'landscape') return real;
  const back = (next: Scene[]) => next.map((v) => fromCanvas(real.scenes.find((s) => s.id === v.id), v, format));
  return { ...real, scenes, preview: (next: Scene[]) => real.preview(back(next)), commit: (next: Scene[]) => real.commit(back(next)) };
}

/** `opts.saveUrl`: save elsewhere (the studio's session); `opts.inPlace`: inside another page, so the address bar is left alone. */
export function useWorkspace(setupId: string, initial: Scene[], firstScene?: string, initialRev = 0, format: CanvasFormat = 'landscape', opts: { saveUrl?: string; inPlace?: boolean } = {}) {
  const realDoc = useSceneDoc(setupId, initial, initialRev, opts.saveUrl);
  const doc = useCanvasDoc(realDoc, format);
  const [sceneId, setSceneId] = useState(initial.some((s) => s.id === firstScene) ? firstScene! : initial[0]?.id ?? '');
  const [selectedRaw, setSelected] = useState<string[]>([]);
  const scene = doc.scenes.find((s) => s.id === sceneId) ?? doc.scenes[0];
  const selected = selectedRaw.filter((id) => scene?.layers.some((l) => l.id === id));
  const layer = selected.length === 1 ? scene.layers.find((l) => l.id === selected[0]) ?? null : null;
  const pickScene = (id: string) => {
    setSceneId(id); setSelected([]);
    if (opts.inPlace) return;
    const url = new URL(window.location.href); url.searchParams.set('scene', id); window.history.replaceState(null, '', url);
  };
  const ops = useLayerOps(doc, scene, selected, setSelected);
  /** A menu or key acts on the selection; a right-click on an unselected source acts on that one. */
  const targets = (id: string | null) => (id && !selected.includes(id) ? [id] : selected);
  const command = (c: MenuCommand, id: string | null) => {
    if (c === 'paste') return ops.paste();
    const ids = targets(id);
    if (!ids.length) return;
    if (c.startsWith('t:')) { ops.patchMany(Object.fromEntries(ops.pick(ids).filter((l) => !l.locked).map((l) => [l.id, transform(l, c.slice(2) as TransformAction, CANVAS[format])]))); return; }
    if (c === 'copy') ops.copy(ids);
    else if (c === 'duplicate') ops.duplicate(ids);
    else if (c === 'remove') ops.remove(ids);
    else if (c === 'visible' || c === 'locked') ops.toggle(ids, c);
    else if (c === 'rename') { setSelected([ids[0]]); window.setTimeout(() => document.querySelector<HTMLInputElement>('input[aria-label="Source name"]')?.select(), 50); }
    else if (c === 'front' || c === 'forward' || c === 'backward' || c === 'back') ops.editLayers((ls) => ids.reduce((acc, x) => reorder(acc, x, c), ls));
  };
  const keys: Keys = {
    undo: doc.undo, redo: doc.redo,
    remove: () => ops.remove(selected),
    duplicate: () => ops.duplicate(selected),
    copy: () => ops.copy(selected),
    paste: ops.paste,
    selectAll: () => setSelected(scene.layers.filter((l) => l.visible && !l.locked).map((l) => l.id)),
    clear: () => setSelected([]),
    nudge: (dx, dy) => ops.patchMany(Object.fromEntries(ops.pick(selected).filter((l) => !l.locked).map((l) => [l.id, { x: l.x + dx, y: l.y + dy }]))),
  };
  const sceneOps = useSceneOps(doc, scene, pickScene);
  return { doc, realDoc, scene, layer, selected, setSelected, pickScene, layerOps: ops, sceneOps, keys, command, canPaste: ops.canPaste, find: ops.find };
}
