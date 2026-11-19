'use client';

import { Fragment, useEffect, useRef } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Keyboard, Loader2, Redo2, Undo2, X } from 'lucide-react';
import { Editable } from '../home/Editable';
import { DIALOG, FOCUS, KBD } from '../ui';
import type { EditSource } from '@/lib/edit/api';
import { SHORTCUTS } from './shortcuts';
import type { EditStore, SaveState } from './useEditDoc';

/**
 * The editor's top bar: back to the take, the edit's name (renamed in place),
 * the save state, undo and redo. The save state is always on screen and says
 * plainly when work is not saved ("never lose an edit" is the first need in
 * docs/editor/EDITOR_RESEARCH.txt): saving, saved, failing (and retrying), or
 * waiting on a choice because the edit changed somewhere else.
 */

const TOOL = `grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-[#2B2E33] hover:bg-[#F1F2F4] disabled:opacity-30 ${FOCUS}`;
const SAVE_TEXT: Record<SaveState, string> = { saved: 'Saved', saving: 'Saving…', error: 'Not saved. Trying again…', conflict: 'Not saved: changed elsewhere' };

export function TopBar({ source, store, onHelp }: { source: EditSource; store: EditStore; onHelp: () => void }) {
  const bad = store.save === 'error' || store.save === 'conflict';
  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-[#E3E5E8] bg-white px-2">
      <Link href={`/dashboard/library/${source.sessionKey}`} aria-label={`Back to ${source.title} in the Library`} title="Back to the take" className={TOOL}><ArrowLeft size={18} aria-hidden /></Link>
      <div className="flex min-w-0 max-w-[46%] items-center gap-1.5 px-1 text-[14px]">
        <span className="hidden max-w-[220px] truncate text-[#6B6F76] xl:inline">{source.title}</span>
        <span className="hidden text-[#9AA0A8] xl:inline" aria-hidden>/</span>
        <Editable value={store.name} label="Edit name" showPencil className="text-[14px] font-semibold" onSave={store.rename} />
      </div>
      <span className="mx-1.5 h-6 w-px shrink-0 bg-[#E3E5E8]" />
      <button type="button" onClick={store.undo} disabled={!store.canUndo} aria-label={store.undoLabel ? `Undo ${store.undoLabel}` : 'Undo'} title={store.undoLabel ? `Undo ${store.undoLabel} (⌘Z)` : 'Nothing to undo'} className={TOOL}><Undo2 size={17} aria-hidden /></button>
      <button type="button" onClick={store.redo} disabled={!store.canRedo} aria-label={store.redoLabel ? `Redo ${store.redoLabel}` : 'Redo'} title={store.redoLabel ? `Redo ${store.redoLabel} (⇧⌘Z)` : 'Nothing to redo'} className={TOOL}><Redo2 size={17} aria-hidden /></button>
      <button type="button" onClick={onHelp} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" className={TOOL}><Keyboard size={17} aria-hidden /></button>
      <p role="status" data-testid="edit-save" data-save={store.save} className={`ml-auto mr-2 flex items-center gap-1.5 whitespace-nowrap text-[13px] ${bad ? 'font-medium text-[#C42A14]' : 'text-[#6B6F76]'}`}>
        {store.save === 'saved' && <Check size={14} aria-hidden />}
        {store.save === 'saving' && <Loader2 size={13} className="animate-spin" aria-hidden />}
        {store.save === 'error' && store.problem ? `Not saved. ${store.problem}` : SAVE_TEXT[store.save]}
      </p>
    </header>
  );
}

/** Shown when the edit was changed in another tab or on another device: nothing is saved until one is chosen. */
export function ConflictBar({ onKeep }: { onKeep: () => void }) {
  return (
    <div role="alert" className="flex shrink-0 items-center gap-3 border-b border-[#F3C9C1] bg-[#FFF1EE] px-4 py-2 text-[13px] text-[#7A1A0B]">
      <span className="flex-1">This edit was changed in another tab or on another device. Your changes here aren’t saved yet.</span>
      <button type="button" onClick={() => window.location.reload()} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 font-semibold text-black ${FOCUS}`}>Load the newer version</button>
      <button type="button" onClick={onKeep} className={`rounded-full border-[1.5px] border-[#7A1A0B] px-3 py-1 font-semibold ${FOCUS}`}>Keep mine</button>
    </div>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => before?.focus?.();
  }, []);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-6" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onKeyDown={(e) => { if (e.key === 'Escape' || e.key === '?') { e.stopPropagation(); onClose(); } if (e.key === 'Tab') { e.preventDefault(); close.current?.focus(); } }} className={`${DIALOG} max-h-full w-full max-w-[860px] overflow-y-auto p-6`}>
        <div className="flex items-center justify-between">
          <h2 className="font-tape-display text-[22px] font-medium tracking-[-0.02em]">Keyboard shortcuts</h2>
          <button ref={close} type="button" onClick={onClose} aria-label="Close" className={TOOL}><X size={18} aria-hidden /></button>
        </div>
        <div className="mt-4 grid gap-x-8 gap-y-5 md:grid-cols-3">
          {SHORTCUTS.map((g) => (
            <section key={g.group} aria-label={g.group}>
              <h3 className="text-[13px] font-semibold text-[#6B6F76]">{g.group}</h3>
              <dl className="mt-2 grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-2 text-[13px]">
                {g.keys.map(([k, v]) => <Fragment key={k}><dt><kbd className={KBD}>{k}</kbd></dt><dd className="text-[#2B2E33]">{v}</dd></Fragment>)}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
