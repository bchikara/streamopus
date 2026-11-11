'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Camera, Check, Crop, Image as ImageIcon, Monitor, Plus, Redo2, SlidersHorizontal, Type, Undo2 } from 'lucide-react';
import type { LayerType, Scene } from '@/lib/stage/scene';
import { AddSourceDialog } from './AddSourceDialog';
import { ContextMenu, type MenuState } from './ContextMenu';
import { Mixer } from './Mixer';
import { EditorCanvas } from './EditorCanvas';
import { Inspector } from './Inspector';
import { LayerList, SceneList } from './SidePanels';
import { TemplateDialog } from './TemplateDialog';
import { useLocalSources } from './useLocalSources';
import { patchLayer } from './useSceneDoc';
import { useWorkspace, type Keys } from './useWorkspace';

/**
 * The scene workspace: Figma's frame (tools on top, layers left, canvas in the
 * middle on a neutral board, properties right) holding Streamlabs Desktop's
 * model (scenes, sources, Add source catalogue). Full screen so the canvas is
 * big; everything autosaves to the setup.
 */

const SAVE_TEXT = { saved: 'Saved', saving: 'Saving…', unsaved: 'Saving…', error: 'Couldn’t save. Check your connection.' } as const;
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const TOOL = `grid h-9 w-9 place-items-center rounded-[10px] text-[#2B2E33] hover:bg-[#F1F2F4] disabled:opacity-30 ${FOCUS}`;
const QUICK: Array<{ type: LayerType; label: string; Icon: typeof Camera }> = [
  { type: 'camera', label: 'Webcam', Icon: Camera }, { type: 'display', label: 'Screen', Icon: Monitor },
  { type: 'image', label: 'Image', Icon: ImageIcon }, { type: 'text', label: 'Text', Icon: Type },
];

function useEditorKeys(handlers: Keys, paused: boolean) {
  useEffect(() => {
    if (paused) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) handlers.redo(); else handlers.undo(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); handlers.duplicate(); return; }
      if (mod && e.key.toLowerCase() === 'c') { handlers.copy(); return; }
      if (mod && e.key.toLowerCase() === 'v') { e.preventDefault(); handlers.paste(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); handlers.remove(); return; }
      const step = e.shiftKey ? 5 : 0.5;
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (arrows[e.key]) { e.preventDefault(); handlers.nudge(...arrows[e.key]); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlers, paused]);
}

export function SceneEditor({ setupId, setupName, initial, firstScene }: { setupId: string; setupName: string; initial: Scene[]; firstScene?: string }) {
  const w = useWorkspace(setupId, initial, firstScene);
  const local = useLocalSources(w.doc.scenes);
  const [adding, setAdding] = useState(false);
  const [templates, setTemplates] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [cropMode, setCropMode] = useState(false);
  const [mixer, setMixer] = useState(true);
  useEditorKeys(w.keys, adding || templates || menu !== null);
  const openMenu = (layerId: string | null, x: number, y: number) => setMenu({ layerId, x, y });
  const menuLayer = menu?.layerId ? w.find(menu.layerId) : undefined;
  const { doc, scene, layer } = w;
  if (!scene) return null;

  return (
    <div className="fixed inset-0 flex flex-col bg-[#ECEDEF] text-black">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-[#E3E5E8] bg-white px-3">
        <Link href={`/dashboard/setups?setup=${setupId}`} aria-label="Back to setups" className={TOOL}><ArrowLeft size={18} /></Link>
        <p className="min-w-0 truncate text-[14px]"><span className="text-[#6B6F76]">{setupName} /</span> <span className="font-semibold">{scene.name}</span></p>
        <span className="mx-2 h-6 w-px bg-[#E3E5E8]" />
        <button type="button" onClick={doc.undo} disabled={!doc.canUndo} aria-label="Undo" title="Undo (⌘Z)" className={TOOL}><Undo2 size={17} /></button>
        <button type="button" onClick={doc.redo} disabled={!doc.canRedo} aria-label="Redo" title="Redo (⇧⌘Z)" className={TOOL}><Redo2 size={17} /></button>
        <p role="status" className={`ml-auto flex items-center gap-1 text-[13px] ${doc.save === 'error' ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>{doc.save === 'saved' && <Check size={14} />}{SAVE_TEXT[doc.save]}</p>
        <Link href={`/dashboard/setups?setup=${setupId}`} className={`ml-2 rounded-full bg-black px-4 py-2 text-[14px] font-semibold text-white hover:bg-[#2B2E33] ${FOCUS}`}>Done</Link>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside aria-label="Scenes and sources" className="flex w-[264px] shrink-0 flex-col border-r border-[#E3E5E8] bg-[#F7F8F9]">
          <div className="max-h-[48%] overflow-y-auto p-3">
            <SceneList scenes={doc.scenes} current={scene.id} onPick={w.pickScene} onAdd={w.sceneOps.add} onTemplates={() => setTemplates(true)} onRename={w.sceneOps.rename}
              onReorder={w.sceneOps.reorder} onReorderEnd={doc.settle} onDuplicate={w.sceneOps.duplicate} onDelete={w.sceneOps.remove} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto border-t border-[#E3E5E8] p-3">
            <LayerList layers={scene.layers} selected={w.selected} onSelect={w.setSelected} onAdd={() => setAdding(true)} onToggle={w.layerOps.toggle} onRename={w.layerOps.rename}
              onReorder={w.layerOps.reorder} onReorderEnd={doc.settle} onDuplicate={w.layerOps.duplicate} onDelete={w.layerOps.remove} onMenu={openMenu} />
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
        <main className="relative flex min-h-0 flex-1 flex-col items-center justify-center p-8 pb-24" onPointerDown={(e) => { if (e.target === e.currentTarget) w.setSelected(null); }}>
          <div className="w-full" style={{ maxWidth: `calc((100vh - 56px - ${mixer ? 300 : 160}px) * 16 / 9)` }}>
            <EditorCanvas scene={scene} selected={w.selected} onSelect={w.setSelected} sources={local.forScene(scene)} cropMode={cropMode && Boolean(layer)} onMenu={openMenu}
              onPreview={(id, patch) => doc.preview(patchLayer(doc.scenes, scene.id, id, patch))}
              onCommit={(id, patch) => doc.commit(patchLayer(doc.scenes, scene.id, id, patch))} />
          </div>
          <div role="toolbar" aria-label="Add to this scene" className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-[#E3E5E8] bg-white p-1.5 shadow-[0_8px_30px_rgba(0,0,0,0.10)]">
            <button type="button" onClick={() => setAdding(true)} className={`flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#C7F000] px-4 py-2 text-[14px] font-semibold hover:brightness-95 ${FOCUS}`}><Plus size={16} /> Add source</button>
            {QUICK.map(({ type, label, Icon }) => (
              <button key={type} type="button" onClick={() => w.layerOps.add(type)} title={`Add ${label.toLowerCase()}`} aria-label={`Add ${label.toLowerCase()}`} className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-[13px] font-medium hover:bg-[#F1F2F4] ${FOCUS}`}><Icon size={16} /><span className="hidden lg:inline">{label}</span></button>
            ))}
            <span className="mx-1 h-6 w-px bg-[#E3E5E8]" />
            <button type="button" aria-pressed={cropMode} disabled={!layer || layer.type === 'audio'} onClick={() => setCropMode((v) => !v)} title="Crop: drag a handle to trim the edges (or hold Alt)" className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-[13px] font-medium disabled:opacity-30 ${cropMode ? 'bg-[#FF3B1F] text-white' : 'hover:bg-[#F1F2F4]'} ${FOCUS}`}><Crop size={16} /><span className="hidden lg:inline">Crop</span></button>
            <button type="button" aria-pressed={mixer} onClick={() => setMixer((v) => !v)} title="Show or hide the audio mixer" className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-[13px] font-medium ${mixer ? 'bg-[#F1F2F4]' : 'hover:bg-[#F1F2F4]'} ${FOCUS}`}><SlidersHorizontal size={16} /><span className="hidden lg:inline">Mixer</span></button>
          </div>
        </main>
        {mixer && <Mixer scene={scene} streamOf={local.audioOf}
          preview={(id, p) => doc.preview(patchLayer(doc.scenes, scene.id, id, p))}
          commit={(id, p) => doc.commit(patchLayer(doc.scenes, scene.id, id, p))} />}
        </div>
        <aside aria-label="Properties" className="w-[300px] shrink-0 overflow-y-auto border-l border-[#E3E5E8] bg-white">
          <Inspector layer={layer} scene={scene} onPreviewScreen={() => void local.previewScreen()} onRenameScene={(n) => w.sceneOps.rename(scene.id, n)}
            preview={(patch) => layer && doc.preview(patchLayer(doc.scenes, scene.id, layer.id, patch))}
            commit={(patch) => layer && doc.commit(patchLayer(doc.scenes, scene.id, layer.id, patch))} />
        </aside>
      </div>
      <AddSourceDialog open={adding} scenes={doc.scenes} currentSceneId={scene.id} onClose={() => setAdding(false)} onAdd={w.layerOps.add} onReuse={w.layerOps.reuse} />
      <ContextMenu menu={menu} hidden={menuLayer ? !menuLayer.visible : false} locked={Boolean(menuLayer?.locked)} canPaste={w.canPaste} onClose={() => setMenu(null)} onCommand={(c) => w.command(c, menu?.layerId ?? null)} />
      <TemplateDialog open={templates} onClose={() => setTemplates(false)} onPick={w.sceneOps.template} />
    </div>
  );
}
