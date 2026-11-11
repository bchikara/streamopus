'use client';

import { useEffect, useState } from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import { newId, newLayer, type Layer, type LayerType, type Scene } from '@/lib/stage/scene';
import { EditorCanvas } from './EditorCanvas';
import { Inspector } from './Inspector';
import { LayerList, SceneList } from './SidePanels';
import { cloneLayer, editScene, patchLayer, useSceneDoc } from './useSceneDoc';

/**
 * OBS-style scene editor for a setup (docs/setups/06): scenes on the left,
 * layers under them, the real renderer as the canvas, exact values on the
 * right. Everything autosaves to the setup.
 */

const ADD: Array<{ type: LayerType; label: string }> = [
  { type: 'grid', label: 'Everyone on stage' }, { type: 'person', label: 'Person' }, { type: 'screen', label: 'Screen share' },
  { type: 'image', label: 'Image' }, { type: 'video', label: 'Video' }, { type: 'text', label: 'Text' }, { type: 'color', label: 'Colour' },
];
const SAVE_TEXT = { saved: 'All changes saved', saving: 'Saving…', unsaved: 'Saving soon…', error: 'Couldn’t save. Keep the page open and try again.' } as const;
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

function useEditorKeys(handlers: { undo: () => void; redo: () => void; remove: () => void; duplicate: () => void; nudge: (dx: number, dy: number) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) handlers.redo(); else handlers.undo(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); handlers.duplicate(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); handlers.remove(); return; }
      const step = e.shiftKey ? 5 : 0.5;
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (arrows[e.key]) { e.preventDefault(); handlers.nudge(...arrows[e.key]); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlers]);
}

export function SceneEditor({ setupId, initial }: { setupId: string; initial: Scene[] }) {
  const doc = useSceneDoc(setupId, initial);
  const [sceneId, setSceneId] = useState(initial[0]?.id ?? '');
  const [selected, setSelected] = useState<string | null>(null);
  const scene = doc.scenes.find((s) => s.id === sceneId) ?? doc.scenes[0];
  const layer = scene?.layers.find((l) => l.id === selected) ?? null;

  const editLayers = (fn: (layers: Layer[]) => Layer[]) => doc.commit(editScene(doc.scenes, scene.id, (s) => ({ ...s, layers: fn(s.layers) })));
  const add = (type: LayerType) => { const l = newLayer(type); editLayers((ls) => [...ls, l]); setSelected(l.id); };
  const moveLayer = (id: string, dir: -1 | 1) => editLayers((ls) => { const i = ls.findIndex((l) => l.id === id); const j = i + dir; if (j < 0 || j >= ls.length) return ls; const out = [...ls]; [out[i], out[j]] = [out[j], out[i]]; return out; });
  const keys = {
    undo: doc.undo, redo: doc.redo,
    remove: () => { if (layer) { editLayers((ls) => ls.filter((l) => l.id !== layer.id)); setSelected(null); } },
    duplicate: () => { if (layer) { const c = cloneLayer(layer); editLayers((ls) => [...ls, c]); setSelected(c.id); } },
    nudge: (dx: number, dy: number) => { if (layer && !layer.locked) doc.commit(patchLayer(doc.scenes, scene.id, layer.id, { x: layer.x + dx, y: layer.y + dy })); },
  };
  useEditorKeys(keys);
  if (!scene) return null;

  const scenesOp = {
    add: () => { const s: Scene = { id: newId(), name: `Scene ${doc.scenes.length + 1}`, layers: [newLayer('grid')] }; doc.commit([...doc.scenes, s]); setSceneId(s.id); },
    rename: (id: string, name: string) => doc.commit(editScene(doc.scenes, id, (s) => ({ ...s, name }))),
    move: (id: string, dir: -1 | 1) => { const i = doc.scenes.findIndex((s) => s.id === id), j = i + dir; const out = [...doc.scenes]; [out[i], out[j]] = [out[j], out[i]]; doc.commit(out); },
    duplicate: (id: string) => { const src = doc.scenes.find((s) => s.id === id)!; const s: Scene = { id: newId(), name: `${src.name} copy`, layers: src.layers.map((l) => ({ ...cloneLayer(l), name: l.name })) }; doc.commit([...doc.scenes, s]); setSceneId(s.id); },
    remove: (id: string) => { const rest = doc.scenes.filter((s) => s.id !== id); doc.commit(rest); setSceneId(rest[0].id); },
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[240px_minmax(0,1fr)_280px]">
      <div className="space-y-6">
        <SceneList scenes={doc.scenes} current={scene.id} onPick={(id) => { setSceneId(id); setSelected(null); }} onAdd={scenesOp.add} onRename={scenesOp.rename} onMove={scenesOp.move} onDuplicate={scenesOp.duplicate} onDelete={scenesOp.remove} />
        <LayerList layers={scene.layers} selected={selected} onSelect={setSelected} onToggle={(id, k) => doc.commit(patchLayer(doc.scenes, scene.id, id, { [k]: !scene.layers.find((l) => l.id === id)![k] }))} onMove={moveLayer} onDuplicate={(id) => { const c = cloneLayer(scene.layers.find((l) => l.id === id)!); editLayers((ls) => [...ls, c]); setSelected(c.id); }} onDelete={(id) => { editLayers((ls) => ls.filter((l) => l.id !== id)); if (selected === id) setSelected(null); }} />
      </div>
      <div>
        <div className="mb-3 flex items-center gap-2">
          <button type="button" onClick={doc.undo} disabled={!doc.canUndo} aria-label="Undo" title="Undo (Cmd/Ctrl+Z)" className={`grid h-9 w-9 place-items-center rounded-full border border-[#E3E5E8] disabled:opacity-30 ${FOCUS}`}><Undo2 size={16} /></button>
          <button type="button" onClick={doc.redo} disabled={!doc.canRedo} aria-label="Redo" title="Redo (Shift+Cmd/Ctrl+Z)" className={`grid h-9 w-9 place-items-center rounded-full border border-[#E3E5E8] disabled:opacity-30 ${FOCUS}`}><Redo2 size={16} /></button>
          <p role="status" className={`ml-auto text-[13px] ${doc.save === 'error' ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>{SAVE_TEXT[doc.save]}</p>
        </div>
        <EditorCanvas scene={scene} selected={selected} onSelect={setSelected}
          onPreview={(id, patch) => doc.preview(patchLayer(doc.scenes, scene.id, id, patch))}
          onCommit={(id, patch) => doc.commit(patchLayer(doc.scenes, scene.id, id, patch))} />
        <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Add a layer">
          <span className="text-[13px] text-[#6B6F76]">Add</span>
          {ADD.map((a) => <button key={a.type} type="button" onClick={() => add(a.type)} className={`rounded-full border-[1.5px] border-[#C9CDD2] px-3 py-1.5 text-[13px] font-medium hover:border-black ${FOCUS}`}>{a.label}</button>)}
        </div>
      </div>
      <aside aria-label="Layer settings">
        <Inspector layer={layer}
          preview={(patch) => layer && doc.preview(patchLayer(doc.scenes, scene.id, layer.id, patch))}
          commit={(patch) => layer && doc.commit(patchLayer(doc.scenes, scene.id, layer.id, patch))} />
      </aside>
    </div>
  );
}
