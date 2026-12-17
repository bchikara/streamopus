'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Copy, LayoutTemplate, Pencil, Plus, Trash2 } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import { DEFAULT_TRANSITION, newId, type Scene } from '@/lib/stage/scene';
import { saveScenes, type Setup } from './api';
import { TemplateDialog } from './scenes/TemplateDialog';
import { blankScene } from './scenes/templates';
import type { Brand } from '@/lib/stage/brand';
import { ICON_BTN_SM } from '@/components/tape/ui';

/**
 * A setup's scenes at a glance, managed in place (Streamlabs scene list, as
 * cards): drag to reorder, rename, duplicate, delete, add blank or from a
 * show type, see each scene's hotkey and transition. Anything deeper opens
 * the full-screen editor at that scene.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const TILES: StageTile[] = [{ key: 'h', name: 'Host', stream: null, cameraOn: false, host: true }, { key: 'g', name: 'Guest 1', stream: null, cameraOn: false }];
/**
 * Hover actions sit on their own layer above an inert, isolated preview
 * (Canva page thumbnails, Google Slides filmstrip, Figma frame previews): a
 * pack's alert or art never covers them, and solid white outlined buttons
 * read over any picture.
 */
const ICON = `${ICON_BTN_SM} shadow-[0_2px_0_0_#000]`;
const T_LABEL = { cut: 'Cut', fade: 'Fade', slide: 'Slide', stinger: 'Stinger' } as const;

function SceneCard({ s, all, edit, onRename, onDuplicate, onDelete, only, drag, brand, onMove }: {
  brand?: Brand;
  /** Keyboard and pointer alternative to dragging (WCAG 2.5.7); null at that end of the list. */
  onMove: { earlier: (() => void) | null; later: (() => void) | null };
  s: Scene; all: Scene[]; edit: string; onRename: (n: string) => void; onDuplicate: () => void; onDelete: () => void; only: boolean;
  drag: { onDragStart: () => void; onDragOver: (e: React.DragEvent) => void; onDrop: () => void; over: boolean };
}) {
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const t = s.transition ?? DEFAULT_TRANSITION;
  return (
    <li draggable={!renaming} onDragStart={drag.onDragStart} onDragOver={drag.onDragOver} onDrop={drag.onDrop}
      className={`group relative cursor-grab rounded-[16px] border bg-white p-2 active:cursor-grabbing ${drag.over ? 'border-black ring-2 ring-[#C7F000]' : 'border-[#E3E5E8] hover:border-[#9AA0A8]'}`}>
      <Link href={`${edit}?scene=${s.id}`} draggable={false} className={`block overflow-hidden rounded-[10px] ${FOCUS}`} aria-label={`Edit ${s.name}`}>
        <span className="pointer-events-none relative isolate z-0 block" aria-hidden><SceneRenderer tiles={TILES} scene={s} scenes={all} mode="edit" asset={assetUrl} brand={brand} /></span>
      </Link>
      <div className="absolute right-4 top-4 z-10 hidden gap-1.5 group-hover:flex group-focus-within:flex">
        {onMove.earlier && <button type="button" aria-label={`Move ${s.name} earlier`} onClick={onMove.earlier} className={ICON}><ArrowLeft size={14} aria-hidden /></button>}
        {onMove.later && <button type="button" aria-label={`Move ${s.name} later`} onClick={onMove.later} className={ICON}><ArrowRight size={14} aria-hidden /></button>}
        <button type="button" aria-label={`Duplicate ${s.name}`} onClick={onDuplicate} className={ICON}><Copy size={14} aria-hidden /></button>
        <button type="button" aria-label={`Delete ${s.name}`} disabled={only} onClick={() => setConfirm(true)} className={ICON}><Trash2 size={14} aria-hidden /></button>
      </div>
      <div className="flex items-center gap-2 px-1 pb-1 pt-2">
        {renaming ? (
          <input autoFocus defaultValue={s.name} aria-label="Scene name" onBlur={(e) => { setRenaming(false); if (e.target.value.trim() && e.target.value.trim() !== s.name) onRename(e.target.value.trim()); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(false); }} className="min-w-0 flex-1 rounded-[8px] border border-black px-2 py-0.5 text-[15px] font-medium outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black" />
        ) : (
          <button type="button" onClick={() => setRenaming(true)} title="Rename" className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-[6px] text-left ${FOCUS}`}><span className="truncate text-[15px] font-medium">{s.name}</span><Pencil size={12} aria-hidden className="shrink-0 text-[#6B6F76] opacity-0 group-hover:opacity-100" /></button>
        )}
        {s.hotkey && <kbd title="Hotkey in the studio" className="rounded-[5px] border border-[#D5D8DC] px-1.5 font-sans text-[12px] text-[#4A4E55]">{s.hotkey}</kbd>}
        <span className="text-[12px] text-[#6B6F76]">{T_LABEL[t.type]} · {s.layers.length} source{s.layers.length === 1 ? '' : 's'}</span>
      </div>
      {confirm && (
        <div role="alertdialog" aria-label={`Delete ${s.name}?`} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setConfirm(false); } }} className="absolute inset-x-2 bottom-2 z-20 flex items-center gap-2 rounded-[12px] border border-[#E3E5E8] bg-white p-2 text-[13px] shadow-lg">
          <span className="flex-1">Delete <b>{s.name}</b>?</span>
          <button type="button" autoFocus onClick={() => { setConfirm(false); onDelete(); }} className={`rounded-full bg-[#C42A14] px-3 py-1 font-semibold text-white ${FOCUS}`}>Delete</button>
          <button type="button" onClick={() => setConfirm(false)} className={`rounded-full px-2 py-1 hover:bg-[#F1F2F4] ${FOCUS}`}>Keep</button>
        </div>
      )}
    </li>
  );
}

export function ScenesOverview({ setup, onSaved, brand }: { setup: Setup; onSaved: (s: Setup) => void; brand?: Brand }) {
  const edit = `/dashboard/setups/${setup.id}/scenes`;
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [templates, setTemplates] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const save = async (scenes: Scene[]) => {
    const r = await saveScenes(setup.id, scenes, setup.scenesRev ?? 0);
    if (r.setup) { onSaved(r.setup); setNote(null); }
    else if (r.conflict) { onSaved(r.conflict); setNote('These scenes had changed elsewhere, so the latest version is shown. Make your change again.'); }
    else setNote(r.error ?? 'Could not save.');
  };
  const scenes = setup.scenes;
  const move = (from: number, to: number) => { if (from === to) return; const out = [...scenes]; const [x] = out.splice(from, 1); out.splice(to, 0, x); void save(out); };
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-[15px] text-[#4A4E55]">Drag to reorder (or use the arrows on a scene). Switch between them in the studio with a click or their hotkey.</p>
        <button type="button" onClick={() => setTemplates(true)} className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-3.5 py-2 text-[14px] font-medium hover:bg-[#F5F6F7] ${FOCUS}`}><LayoutTemplate size={15} aria-hidden /> Add from a show type</button>
      </div>
      {note && <p role="status" className="mt-3 rounded-[12px] bg-[#FFF6E5] px-3 py-2 text-[13px] text-[#5C4100]">{note}</p>}
      <ul className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" onDragEnd={() => { setDragFrom(null); setOver(null); }}>
        {scenes.map((s, i) => (
          <SceneCard key={s.id} s={s} all={scenes} edit={edit} brand={brand} only={scenes.length === 1}
            onRename={(name) => void save(scenes.map((x) => (x.id === s.id ? { ...x, name } : x)))}
            onDuplicate={() => void save([...scenes.slice(0, i + 1), { ...s, id: newId(), name: `${s.name} copy`, hotkey: '', layers: s.layers.map((l) => ({ ...l, id: newId() })) }, ...scenes.slice(i + 1)])}
            onDelete={() => void save(scenes.filter((x) => x.id !== s.id))}
            onMove={{ earlier: i > 0 ? () => move(i, i - 1) : null, later: i < scenes.length - 1 ? () => move(i, i + 1) : null }}
            drag={{ onDragStart: () => setDragFrom(i), onDragOver: (e) => { e.preventDefault(); setOver(i); }, onDrop: () => { if (dragFrom !== null) move(dragFrom, i); setDragFrom(null); setOver(null); }, over: over === i && dragFrom !== i }} />
        ))}
        <li>
          <button type="button" onClick={() => void save([...scenes, blankScene(scenes.length + 1)])} className={`grid h-full min-h-[200px] w-full place-items-center rounded-[16px] border-[1.5px] border-dashed border-[#C9CDD2] hover:border-black ${FOCUS}`}>
            <span className="text-center"><Plus size={22} className="mx-auto" aria-hidden /><span className="mt-1 block text-[14px] font-semibold">Add a blank scene</span></span>
          </button>
        </li>
      </ul>
      <TemplateDialog open={templates} onClose={() => setTemplates(false)} onPick={(t) => void save([...scenes, ...t.scenes()])} />
    </div>
  );
}
