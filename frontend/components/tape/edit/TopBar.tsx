'use client';

import { useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, Keyboard, Loader2, Redo2, Undo2 } from 'lucide-react';
import { Editable } from '../home/Editable';
import { FOCUS } from '../ui';
import type { EditSource } from '@/lib/edit/api';
import { ExportButton } from './export/ExportButton';
import type { ExportWhere } from './export/ExportForm';
import type { EditStore, SaveState } from './useEditDoc';

/**
 * The editor's top bar: back to the take, the edit's name (renamed in place),
 * the save state, undo and redo. The save state is always on screen and says
 * plainly when work is not saved ("never lose an edit" is the first need in
 * docs/editor/EDITOR_RESEARCH.txt): saving, saved, failing (and retrying), or
 * waiting on a choice because the edit changed somewhere else. Going back
 * waits for the save to land first, and changes a previous visit could not
 * save are offered back under the bar.
 */

const TOOL = `grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-[#2B2E33] hover:bg-[#F1F2F4] disabled:opacity-30 ${FOCUS}`;
const SAVE_TEXT: Record<SaveState, string> = { saved: 'Saved', saving: 'Saving…', error: 'Not saved. Trying again…', conflict: 'Not saved: changed elsewhere' };

/**
 * Back to the take this edit was made from. With something still unsaved the
 * click waits for the save to land and then goes (Google Docs and Figma hold
 * the same way). If it cannot be saved the person stays, is told, and a
 * second click leaves anyway: the changes are kept in this browser and
 * offered back the next time the edit is opened.
 */
function BackLink({ source, store }: { source: EditSource; store: EditStore }) {
  const router = useRouter();
  const [held, setHeld] = useState<'' | 'saving' | 'stuck'>('');
  const href = `/dashboard/library/${source.sessionKey}?take=${source.recordingId}`;
  const go = async (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    // An open name field saves when it loses focus: let that reach the queue before asking what is unsaved.
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (held === 'stuck' || !store.unsaved()) return;
    e.preventDefault();
    if (held === 'saving') return;
    setHeld('saving');
    const done = await store.flush();
    if (done.ok) { router.push(href); return; }
    setHeld('stuck');
    store.say('Not saved yet, so you are still here. Click back again to leave: your changes are kept on this computer.');
  };
  return (
    <Link href={href} onClick={(e) => void go(e)} data-testid="edit-back" data-held={held} aria-label={`Back to ${source.title} in the Library`} title="Back to the take" className={TOOL}>
      {held === 'saving' ? <Loader2 size={17} className="animate-spin" aria-hidden /> : <ArrowLeft size={18} aria-hidden />}
    </Link>
  );
}

export function TopBar({ source, store, onHelp, exportWhere, keyHint, people }: { source: EditSource; store: EditStore; onHelp: () => void; exportWhere?: () => ExportWhere; /** The person's key for an action (keys/useKeymap.ts). */ keyHint?: (actionId: string) => string; /** Who else is here (collab/PeopleHere.tsx). */ people?: ReactNode }) {
  const key = (id: string, fallback: string) => keyHint?.(id) ?? fallback;
  const bad = store.save === 'error' || store.save === 'conflict';
  return (
    <>
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-[#E3E5E8] bg-white px-2">
      <h1 className="sr-only">Editing {store.name}</h1>
      <BackLink source={source} store={store} />
      <div className="flex min-w-0 max-w-[46%] items-center gap-1.5 px-1 text-[14px]">
        <span className="hidden max-w-[220px] truncate text-[#6B6F76] xl:inline">{source.title}</span>
        <span className="hidden text-[#6B6F76] xl:inline" aria-hidden>/</span>
        <Editable value={store.name} label="Edit name" showPencil className="text-[14px] font-semibold" onSave={store.rename} />
      </div>
      <span className="mx-1.5 h-6 w-px shrink-0 bg-[#E3E5E8]" />
      <button type="button" onClick={store.undo} disabled={!store.canUndo} aria-label={store.undoLabel ? `Undo ${store.undoLabel}` : 'Undo'} title={store.undoLabel ? `Undo ${store.undoLabel}${key('edit.undo', '⌘Z') ? ` (${key('edit.undo', '⌘Z')})` : ''}` : 'Nothing to undo'} className={TOOL}><Undo2 size={17} aria-hidden /></button>
      <button type="button" onClick={store.redo} disabled={!store.canRedo} aria-label={store.redoLabel ? `Redo ${store.redoLabel}` : 'Redo'} title={store.redoLabel ? `Redo ${store.redoLabel}${key('edit.redo', '⇧⌘Z') ? ` (${key('edit.redo', '⇧⌘Z')})` : ''}` : 'Nothing to redo'} className={TOOL}><Redo2 size={17} aria-hidden /></button>
      <button type="button" onClick={onHelp} aria-label="Keyboard shortcuts" title={key('help.keys', '?') ? `Keyboard shortcuts (${key('help.keys', '?')})` : 'Keyboard shortcuts'} className={TOOL}><Keyboard size={17} aria-hidden /></button>
      <div className="ml-2 flex min-w-0 flex-1 justify-end">{people}</div>
      <p role="status" data-testid="edit-save" data-save={store.save} className={`mx-2 ${store.readOnly ? 'hidden' : 'flex'} shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] ${bad ? 'font-medium text-[#C42A14]' : 'text-[#6B6F76]'}`}>
        {store.save === 'saved' && <Check size={14} aria-hidden />}
        {store.save === 'saving' && <Loader2 size={13} className="animate-spin" aria-hidden />}
        {store.save === 'error' && store.problem ? `Not saved. ${store.problem}` : SAVE_TEXT[store.save]}
      </p>
      <ExportButton source={source} store={store} where={exportWhere} />
    </header>
    {store.draft && <RestoreBar at={store.draft.at} onRestore={store.restoreDraft} onDrop={store.dropDraft} />}
    </>
  );
}

const clockTime = (at: number) => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * Shown when this browser still holds changes the server never got (the page
 * closed before the save landed). Word's document recovery and Figma's
 * unsynced-changes notice: say what was found and when, offer it back, and
 * change nothing until the person picks. Restoring is one undo step.
 */
export function RestoreBar({ at, onRestore, onDrop }: { at: number; onRestore: () => void; onDrop: () => void }) {
  return (
    <div role="status" data-testid="edit-restore" className="flex shrink-0 items-center gap-3 border-b border-[#E3E5E8] bg-[#F6F7F8] px-4 py-2 text-[13px] text-black">
      <span className="flex-1">Changes from {clockTime(at)} were not saved before the editor closed. They are still on this computer.</span>
      <button type="button" onClick={onRestore} className={`rounded-full border-2 border-black bg-[#C7F000] px-3 py-1 font-semibold text-black ${FOCUS}`}>Restore unsaved changes</button>
      <button type="button" onClick={onDrop} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 font-medium text-black ${FOCUS}`}>Discard them</button>
    </div>
  );
}

/**
 * Shown only when someone else's newer save could not be read to merge onto
 * (normally their change is merged in by itself, collab/useRebase.ts).
 * Nothing is saved over theirs; reloading brings their version, and the
 * changes made here are kept in this browser and offered back (RestoreBar).
 */
export function ConflictBar() {
  return (
    <div role="alert" className="flex shrink-0 items-center gap-3 border-b border-[#F3C9C1] bg-[#FFF1EE] px-4 py-2 text-[13px] text-[#7A1A0B]">
      <span className="flex-1">This edit was changed somewhere else and the newer version could not be loaded. Your changes here are kept on this computer.</span>
      <button type="button" onClick={() => window.location.reload()} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 font-semibold text-black ${FOCUS}`}>Load the newer version</button>
    </div>
  );
}
