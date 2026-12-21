'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Camera, Check, Crop, Image as ImageIcon, Keyboard, Monitor, Package, Plus, Redo2, Type, Undo2, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { SavePackSheet } from '../packs/SavePackSheet';
import { useWorkspacePacks } from '@/lib/packs/useWorkspacePacks';
import { heardOnly, type Layer, type LayerType, type Scene } from '@/lib/stage/scene';
import { AddSourceDialog } from './AddSourceDialog';
import { ContextMenu, type MenuState } from './ContextMenu';
import { Mixer } from './Mixer';
import { EditorCanvas } from './EditorCanvas';
import { VerticalPreview } from './VerticalPreview';
import { Inspector } from './Inspector';
import { packById } from '@/lib/packs';
import { fieldValues, resetLayer } from '@/lib/packs/look';
import { LayerList, SceneList } from './SidePanels';
import { TemplateDialog } from './TemplateDialog';
import { useLocalSources } from './useLocalSources';
import { editScene, patchLayer, patchLayers } from './useSceneDoc';
import { OVERRIDES, syncFromLandscape } from '@/lib/stage/vertical';
import { PeopleStepper } from './PeopleStepper';
import { asSceneTemplate, deleteTemplate, listTemplates, saveTemplate, type UserTemplate } from '../api';
import { MultiPanel } from './MultiPanel';
import { EditorGoLive, SetupTitle } from './EditorBar';
import { SceneSettings } from './SceneSettings';
import { Splitter, useStoredSize } from './Splitter';
import { useWorkspace, type Keys } from './useWorkspace';
import { BrandContext } from './ColorField';
import { DEFAULT_BRAND, type Brand } from '@/lib/stage/brand';
import { StudioBanner, useKeysStayHere, type StudioEditing } from './StudioEditBar';
import { LimitedInspector } from './LimitedInspector';
import { LIMITED_REASON } from '@/lib/stage/producerLimits';

/**
 * The scene workspace, laid out like Streamlabs Desktop (owner, 2026-11-11:
 * "too much empty space"): the canvas fills the top, Scenes, Sources and
 * Mixer dock side by side underneath, and Properties opens on the right only
 * while a source is selected. Every edge is draggable and remembered.
 * Everything autosaves to the setup.
 */

const SAVE_TEXT = { saved: 'Saved', saving: 'Saving…', unsaved: 'Saving…', error: 'Couldn’t save. Check your connection.', conflict: 'Not saved: changed elsewhere', refused: 'Not saved' } as const;
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';
const TOOL = `grid h-9 w-9 place-items-center rounded-[10px] text-[#2B2E33] hover:bg-[#F1F2F4] disabled:opacity-30 ${FOCUS}`;
const QUICK: Array<{ type: LayerType; label: string; Icon: typeof Camera }> = [
  { type: 'camera', label: 'Webcam', Icon: Camera }, { type: 'display', label: 'Screen', Icon: Monitor },
  { type: 'image', label: 'Image', Icon: ImageIcon }, { type: 'text', label: 'Text', Icon: Type },
];

/** `onDocument`: inside the studio the keys are heard on document, ahead of the studio's own shortcuts (StudioEditBar.tsx). */
function useEditorKeys(handlers: Keys, paused: boolean, onDocument = false) {
  useEffect(() => {
    if (paused) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) handlers.redo(); else handlers.undo(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); handlers.duplicate(); return; }
      if (mod && e.key.toLowerCase() === 'c') { handlers.copy(); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); handlers.selectAll(); return; }
      if (e.key === 'Escape') { handlers.clear(); return; }
      if (mod && e.key.toLowerCase() === 'v') { e.preventDefault(); handlers.paste(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); handlers.remove(); return; }
      const step = e.shiftKey ? 5 : 0.5;
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (arrows[e.key]) { e.preventDefault(); handlers.nudge(...arrows[e.key]); }
    };
    const at: Pick<Window, 'addEventListener' | 'removeEventListener'> = onDocument ? document : window;
    at.addEventListener('keydown', onKey);
    return () => at.removeEventListener('keydown', onKey);
  }, [handlers, paused, onDocument]);
}

export const EDITOR_SHORTCUTS: [string, string][] = [['Click, ⌘-click, Shift-click', 'Select one, add, range'], ['Drag on empty canvas', 'Select by box'], ['⌘A / Esc', 'Select all, none'], ['Drag', 'Move (⌘ held: no snapping)'], ['Shift + corner', 'Keep the shape'], ['Alt + handle', 'Crop'], ['Arrows', 'Nudge (Shift for more)'], ['⌘C / ⌘V', 'Copy, paste'], ['⌘D', 'Duplicate'], ['Delete', 'Remove'], ['⌘Z / ⇧⌘Z', 'Undo, redo'], ['Right-click', 'Transform and more']];

function Shortcuts() {
  const [open, setOpen] = useState(false);
  // Escape or Tab-out closes the list; focus goes back to the keyboard button.
  const list = useFocusScope<HTMLDListElement>(open, () => setOpen(false), { trap: false });
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="scene-editor-shortcuts" aria-label="Keyboard shortcuts" title="Keyboard shortcuts" className={TOOL}><Keyboard size={17} aria-hidden /></button>
      {open && (
        <dl ref={list} id="scene-editor-shortcuts" className="absolute left-0 top-11 z-40 grid w-[280px] grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-[12px] border-2 border-black bg-white p-3 text-[12px] text-[#4A4E55] shadow-[0_4px_0_0_#000]">
          {EDITOR_SHORTCUTS.map(([k, v]) => <Fragment key={k}><dt className="font-medium text-black">{k}</dt><dd>{v}</dd></Fragment>)}
        </dl>
      )}
    </div>
  );
}

/** Largest 16:9 box that fits the board. */
/** Largest canvas of the given shape (width / height) that fits the work area. */
function useFit(aspect: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, w: box.w ? Math.max(120, Math.min(box.w, box.h * aspect)) : 0 };
}

/** 0: edit 16:9; 1: edit 16:9 with the 9:16 version beside it; 2: edit the 9:16 canvas; 3: edit the 1:1 canvas. */
const CANVAS_MODES = [
  { label: '16:9', title: 'Edit the landscape canvas', format: 'landscape' },
  { label: 'Both', title: 'Edit landscape and watch the 9:16 version beside it', format: 'landscape' },
  { label: '9:16', title: 'Edit the vertical canvas (TikTok, Reels, Shorts)', format: 'portrait' },
  { label: '1:1', title: 'Edit the square canvas (feed posts)', format: 'square' },
] as const;
const ASPECT = { landscape: 16 / 9, portrait: 9 / 16, square: 1 } as const;

/** `studio`: opened inside the live studio (StudioSceneEditor), saving through the session and saying what is on air. */
export function SceneEditor({ setupId, setupName, initial, firstScene, rev = 0, brand = DEFAULT_BRAND, studio }: { setupId: string; setupName: string; initial: Scene[]; firstScene?: string; rev?: number; brand?: Brand; studio?: StudioEditing }) {
  const [canvasMode, setCanvasMode] = useStoredSize('vertical', 0, 0, CANVAS_MODES.length - 1);
  const [mine, setMine] = useState<UserTemplate[]>([]);
  useEffect(() => { void listTemplates().then(setMine); }, []);
  const format = CANVAS_MODES[canvasMode].format;
  const w = useWorkspace(setupId, initial, firstScene, rev, format, studio ? { saveUrl: `/api/sessions/${studio.sessionId}/scenes`, inPlace: true } : {});
  const local = useLocalSources(w.doc.scenes);
  const [adding, setAdding] = useState(false);
  const [templates, setTemplates] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [cropMode, setCropMode] = useState(false);
  const [sceneSettings, setSceneSettings] = useState(false);
  // Theme builder (docs/THEME_PACKS.md 13): "Save as pack" turns these scenes into the workspace's own pack; made from "Make your own" it is the main action.
  const [packing, setPacking] = useState(false);
  const building = useSearchParams()?.get('build') === '1';
  useWorkspacePacks();
  const [people, setPeople] = useStoredSize('people', 3, 1, 12);
  const [dockH, setDockH, resetDock] = useStoredSize('dock', 260, 140, 520);
  const [scenesW, setScenesW, resetScenes] = useStoredSize('scenes', 300, 200, 560);
  const [mixerW, setMixerW, resetMixer] = useStoredSize('mixer', 320, 220, 560);
  const [propsW, setPropsW, resetProps] = useStoredSize('props', 300, 240, 520);
  const fit = useFit(ASPECT[format]);
  const { notice, clearNotice } = w.doc;
  useEffect(() => { if (!notice) return; const t = window.setTimeout(clearNotice, 2200); return () => window.clearTimeout(t); }, [notice, clearNotice]);
  // A producer who may only arrange and reword (StudioEditing.limited): tools the server refuses are not offered (lib/stage/producerLimits.ts).
  const limited = Boolean(studio?.limited);
  const keys: Keys = limited ? { ...w.keys, remove: () => undefined, duplicate: () => undefined, copy: () => undefined, paste: () => undefined } : w.keys;
  useEditorKeys(keys, adding || templates || packing || menu !== null, Boolean(studio));
  useKeysStayHere(Boolean(studio));
  const openMenu = (layerId: string | null, x: number, y: number) => setMenu({ layerId, x, y });
  const menuLayer = menu?.layerId ? w.find(menu.layerId) : undefined;
  const { doc, scene, layer } = w;
  if (!scene) return null;
  const preview = (id: string, p: Partial<Layer>) => doc.preview(patchLayer(doc.scenes, scene.id, id, p));
  const commit = (id: string, p: Partial<Layer>) => doc.commit(patchLayer(doc.scenes, scene.id, id, p));
  // A moved show-pack layer back in the pack's place, with the creator's words (lib/packs/look.ts).
  const resetToPack = (id: string) => { const pack = packById(scene.pack?.id); return pack ? () => doc.commit(resetLayer(doc.scenes, scene.id, id, fieldValues(pack, doc.scenes))) : undefined; };
  const previewMany = (p: Record<string, Partial<Layer>>) => doc.preview(patchLayers(doc.scenes, scene.id, p));
  const commitMany = (p: Record<string, Partial<Layer>>) => doc.commit(patchLayers(doc.scenes, scene.id, p));
  const many = w.selected.length > 1 ? w.layerOps.pick(w.selected) : [];
  /** Saves the scene as it really is (both canvases' placements), not the view of the canvas being edited. */
  const savePreset = async () => {
    const real = w.realDoc.scenes.find((s) => s.id === scene.id) ?? scene;
    const r = await saveTemplate({ kind: 'scene', name: real.name, scenes: [real] });
    if (r.template) setMine((m) => [r.template!, ...m]);
    return r.error ?? null;
  };

  return (
    <BrandContext.Provider value={brand}>
    <div role={studio ? 'dialog' : undefined} aria-modal={studio ? true : undefined} aria-label={studio ? `Edit scene ${scene.name}` : undefined} className={`fixed inset-0 flex flex-col bg-[#ECEDEF] text-black ${studio ? 'z-[80]' : ''}`}>
      {/* Wraps to a second row when it does not fit (Figma's and Canva's toolbars do the same below their full width): it
          held 18 controls in one 48 px row and pushed Add source, Save and Done off the screen at 390 and 1024 px. */}
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-1.5 border-b border-[#E3E5E8] bg-white px-2 py-1">
        <h1 className="sr-only">Scene editor: {scene.name}</h1>
        {studio
          ? <button type="button" onClick={studio.onClose} aria-label="Close the scene editor" title="Close the scene editor" className={TOOL}><ArrowLeft size={18} aria-hidden /></button>
          : <Link href={`/dashboard/setups?setup=${setupId}`} aria-label="Back to setups" className={TOOL}><ArrowLeft size={18} aria-hidden /></Link>}
        <div className="flex min-w-0 max-w-[360px] items-center gap-1 px-1 text-[14px] sm:min-w-[200px] sm:shrink-0">{studio ? <span className="truncate text-[#4A4E55]">{setupName}</span> : <SetupTitle setupId={setupId} name={setupName} />}<span className="text-[#6B6F76]">/</span> <span className="truncate font-semibold">{scene.name}</span></div>
        <span className="mx-1.5 h-6 w-px bg-[#E3E5E8]" />
        <button type="button" onClick={doc.undo} disabled={!doc.canUndo} aria-label={doc.undoLabel ? `Undo ${doc.undoLabel}` : 'Undo'} title={doc.undoLabel ? `Undo ${doc.undoLabel} (⌘Z)` : 'Nothing to undo'} className={TOOL}><Undo2 size={17} aria-hidden /></button>
        <button type="button" onClick={doc.redo} disabled={!doc.canRedo} aria-label={doc.redoLabel ? `Redo ${doc.redoLabel}` : 'Redo'} title={doc.redoLabel ? `Redo ${doc.redoLabel} (⇧⌘Z)` : 'Nothing to redo'} className={TOOL}><Redo2 size={17} aria-hidden /></button>
        <Shortcuts />
        <span className="mx-1.5 h-6 w-px bg-[#E3E5E8]" />
        {limited ? (
          <span data-testid="studio-edit-limited-chip" title={LIMITED_REASON} className="whitespace-nowrap rounded-full bg-[#F6F7F8] px-2.5 py-1 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">Arrange and reword only</span>
        ) : (
          <>
            <button type="button" onClick={() => setAdding(true)} className={`${BTN_PRIMARY_SM} whitespace-nowrap !text-[13px]`}><Plus size={15} aria-hidden /> Add source</button>
            {QUICK.map(({ type, label, Icon }) => (
              <button key={type} type="button" onClick={() => w.layerOps.add(type)} title={`Add ${label.toLowerCase()}`} aria-label={`Add ${label.toLowerCase()}`} className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[13px] font-medium hover:bg-[#F1F2F4] ${FOCUS}`}><Icon size={15} aria-hidden /><span className="hidden 2xl:inline">{label}</span></button>
            ))}
            <button type="button" aria-pressed={cropMode} disabled={!layer || heardOnly(layer)} onClick={() => setCropMode((v) => !v)} title="Crop: drag a handle to trim the edges (or hold Alt)" className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[13px] font-medium disabled:opacity-30 ${cropMode ? 'bg-[#FF3B1F] text-black' : 'hover:bg-[#F1F2F4]'} ${FOCUS}`}><Crop size={15} aria-hidden /><span className="hidden 2xl:inline">Crop</span></button>
          </>
        )}
        <div role="radiogroup" aria-label="Canvas" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true })} className="ml-auto flex rounded-full border-[1.5px] border-black bg-white p-0.5">
          {CANVAS_MODES.map((m, i) => (
            <button key={m.label} type="button" role="radio" aria-checked={canvasMode === i} tabIndex={canvasMode === i ? 0 : -1} title={m.title} onClick={() => { setCanvasMode(i); w.setSelected([]); }}
              className={`rounded-full px-2.5 py-1 text-[13px] font-medium ${canvasMode === i ? 'bg-black text-white' : 'text-[#4A4E55] hover:text-black'} ${FOCUS}`}>{m.label}</button>
          ))}
        </div>
        {format !== 'landscape' && w.realDoc.scenes.find((s) => s.id === scene.id)?.[OVERRIDES[format]] && (
          <button type="button" onClick={() => w.realDoc.commit(editScene(w.realDoc.scenes, scene.id, (s) => syncFromLandscape(s, format)))} title={`Drop your ${CANVAS_MODES[canvasMode].label} changes for this scene and follow the landscape layout again`}
            className={`whitespace-nowrap rounded-full px-2.5 py-1.5 text-[13px] font-medium hover:bg-[#F1F2F4] ${FOCUS}`}>Sync from 16:9</button>
        )}
        <PeopleStepper value={people} onChange={setPeople} disabled={!scene.layers.some((l) => (l.type === 'grid' || l.type === 'person') && l.visible)} />
        <p role="status" className={`ml-3 flex items-center gap-1 whitespace-nowrap text-[13px] ${doc.save === 'error' || doc.save === 'conflict' || doc.save === 'refused' ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>{doc.save === 'saved' && <Check size={14} aria-hidden />}{SAVE_TEXT[doc.save]}</p>
        {!studio && <button type="button" onClick={() => setPacking(true)} title="Save these scenes as your own show pack" className={`${building ? BTN_PRIMARY_SM : BTN_SECONDARY} ml-2 whitespace-nowrap !py-1.5 !text-[13px]`}><Package size={14} aria-hidden /> Save as pack</button>}
        {!studio && <EditorGoLive setupId={setupId} name={setupName} saved={doc.save === 'saved'} />}
        {studio
          ? <button type="button" onClick={studio.onClose} className={`${BTN_SECONDARY} ml-2 whitespace-nowrap !py-1.5 !text-[13px] font-semibold`}>Back to the show</button>
          : <Link href={`/dashboard/setups?setup=${setupId}`} className={`${BTN_SECONDARY} ml-2 !py-1.5 !text-[13px] font-semibold`}>Done</Link>}
      </header>
      {studio && <StudioBanner studio={studio} sceneId={scene.id} sceneName={scene.name} />}
      {doc.save === 'refused' && <p role="alert" data-testid="scene-save-refused" className="border-b border-[#F3C9C1] bg-[#FFF1EE] px-4 py-2 text-[13px] text-[#7A1A0B]">{doc.refusal ?? 'This change cannot be saved here. Undo it to keep saving.'}</p>}
      {doc.save === 'conflict' && (
        <div role="alert" className="flex items-center gap-3 border-b border-[#F3C9C1] bg-[#FFF1EE] px-4 py-2 text-[13px] text-[#7A1A0B]">
          <span className="flex-1">These scenes were changed in another tab or on another device. Your edits here aren’t saved yet.</span>
          <button type="button" onClick={() => window.location.reload()} className={`rounded-full bg-black px-3 py-1 font-semibold text-white ${FOCUS}`}>Load the newer version</button>
          <button type="button" onClick={doc.keepMine} className={`rounded-full border border-[#7A1A0B] px-3 py-1 font-semibold ${FOCUS}`}>Keep mine</button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
          <main ref={fit.ref} className="relative grid min-h-0 min-w-0 flex-1 place-items-center overflow-hidden p-3" onPointerDown={(e) => { if (e.target === e.currentTarget) w.setSelected([]); }}>
            <div style={{ width: fit.w || undefined }} className="w-full">
              <EditorCanvas format={format} scene={scene} selected={w.selected} onSelect={w.setSelected} sources={local.forScene(scene)} cropMode={cropMode && Boolean(layer)} noCrop={limited} onMenu={openMenu} people={people} scenes={doc.scenes} onPreview={previewMany} onCommit={commitMany} />
            </div>
            <p aria-live="polite" className={`pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black px-3 py-1.5 text-[12px] font-medium text-white transition-opacity ${notice ? 'opacity-100' : 'opacity-0'}`}>{notice ?? ''}</p>
          </main>
          {canvasMode === 1 && <VerticalPreview scene={w.realDoc.scenes.find((s) => s.id === scene.id) ?? scene} scenes={doc.scenes} people={people} sources={local.forScene(scene)} />}
          </div>
          <Splitter axis="y" invert label="Resize the docks" size={dockH} onSize={setDockH} onReset={resetDock} />
          <div className="flex shrink-0 border-t border-[#E3E5E8] bg-[#F7F8F9]" style={{ height: dockH }}>
            {/* Scenes and Mixer keep at most a third each, so Sources never drops to 60 px when Properties opens at 1024 px. */}
            <div className="min-h-0 max-w-[32%] overflow-y-auto p-3" style={{ width: scenesW }}>
              <SceneList limited={limited} scenes={doc.scenes} current={scene.id} onPick={w.pickScene} onAdd={w.sceneOps.add} onTemplates={() => setTemplates(true)} onRename={w.sceneOps.rename}
                onReorder={w.sceneOps.reorder} onReorderEnd={doc.settle} onDuplicate={w.sceneOps.duplicate} onDelete={w.sceneOps.remove} onSettings={(id) => { w.pickScene(id); setSceneSettings(true); }} />
            </div>
            <Splitter axis="x" label="Resize scenes" size={scenesW} onSize={setScenesW} onReset={resetScenes} />
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto border-x border-[#E3E5E8] p-3">
              <LayerList limited={limited} layers={scene.layers} selected={w.selected} onSelect={w.setSelected} onAdd={() => setAdding(true)} onToggle={(id, k) => w.layerOps.toggle([id], k)} onRename={w.layerOps.rename}
                onReorder={w.layerOps.reorder} onReorderEnd={doc.settle} onDuplicate={(id) => w.layerOps.duplicate([id])} onDelete={(id) => w.layerOps.remove([id])} onMenu={openMenu} />
            </div>
            <Splitter axis="x" invert label="Resize mixer" size={mixerW} onSize={setMixerW} onReset={resetMixer} />
            <div className="min-h-0 max-w-[32%] p-3" style={{ width: mixerW }}>
              {limited
                ? <section aria-label="Mixer"><h3 className="mb-2 text-[13px] font-semibold">Mixer</h3><p className="text-[12px] text-[#4A4E55]">Sound levels stay as the host set them. {LIMITED_REASON}</p></section>
                : <Mixer scene={scene} streamOf={local.audioOf} preview={preview} commit={commit} />}
            </div>
          </div>
        </div>
        {(layer || many.length > 0 || sceneSettings) && (
          <>
            <Splitter axis="x" invert label="Resize properties" size={propsW} onSize={setPropsW} onReset={resetProps} />
            <aside aria-label="Properties" className="relative shrink-0 overflow-y-auto border-l border-[#E3E5E8] bg-white" style={{ width: propsW }}>
              <button type="button" onClick={() => { w.setSelected([]); setSceneSettings(false); }} aria-label="Close properties" className={`absolute right-2 top-2.5 z-10 grid h-8 w-8 place-items-center rounded-[8px] text-[#6B6F76] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`}><X size={16} aria-hidden /></button>
              {layer && limited ? (
                <LimitedInspector layer={layer} preview={(patch) => preview(layer.id, patch)} commit={(patch) => commit(layer.id, patch)} onAlign={(a) => w.layerOps.align([layer.id], a)} />
              ) : layer ? (
                <Inspector layer={layer} scene={scene} scenes={doc.scenes} onTest={local.preview} onRenameScene={(n) => w.sceneOps.rename(scene.id, n)} onAlign={(a) => w.layerOps.align([layer.id], a)}
                  preview={(patch) => preview(layer.id, patch)} commit={(patch) => commit(layer.id, patch)}
                  onResetToPack={resetToPack(layer.id)} />
              ) : many.length === 0 ? (
                <SceneSettings scene={scene} all={doc.scenes} onChange={(p) => w.sceneOps.update(scene.id, p)} onSavePreset={savePreset} />
              ) : (
                <MultiPanel limited={limited} layers={many} onAlign={(a) => w.layerOps.align(w.selected, a)} onToggle={(k) => w.layerOps.toggle(w.selected, k)} onDuplicate={() => w.layerOps.duplicate(w.selected)} onRemove={() => w.layerOps.remove(w.selected)} />
              )}
            </aside>
          </>
        )}
      </div>
      <SavePackSheet open={packing} onClose={() => setPacking(false)} setupId={setupId} scenes={w.realDoc.scenes} brand={brand} ready={doc.save === 'saved'} />
      <AddSourceDialog open={adding} scenes={doc.scenes} currentSceneId={scene.id} onClose={() => setAdding(false)} onAdd={w.layerOps.addKind} onReuse={w.layerOps.reuse} />
      <ContextMenu limited={limited} menu={menu} hidden={menuLayer ? !menuLayer.visible : false} locked={Boolean(menuLayer?.locked)} canPaste={w.canPaste} onClose={() => setMenu(null)} onCommand={(c) => w.command(c, menu?.layerId ?? null)} />
      <TemplateDialog open={templates} onClose={() => setTemplates(false)} onPick={w.sceneOps.template} mine={mine.map(asSceneTemplate)}
        onDelete={(t) => void deleteTemplate(t.id).then(() => setMine((m) => m.filter((x) => x.id !== t.id)))} />
    </div>
    </BrandContext.Provider>
  );
}
