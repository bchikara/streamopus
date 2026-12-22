'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BarChart3, FolderInput, Loader2, MoreHorizontal, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useMenu } from '@/lib/a11y/useMenu';
import { Editable } from '../home/Editable';
import { BTN_DANGER_SM, BTN_SECONDARY, FOCUS, ICON_BTN, MENU, MENU_ITEM } from '../ui';
import { useFocusScope, useFocusWhen } from '@/lib/a11y/useFocusScope';
import { useLibrary, type SessionDetail } from './data';

/**
 * Rename, move to another show and delete from the session page (moved from
 * the old show page).
 * The title renames in place (click it, like a file name in Finder or
 * Frame.io). Move, Engagement and Delete sit behind one "..." menu with
 * Delete last and in red (Linear's issue header and Frame.io's asset page
 * keep one or two main actions visible and put the rest in "More"). Delete
 * asks once, says what goes (every take and its files) and that it waits in
 * the Trash for 30 days (Google Drive, Descript: delete is undoable, so the
 * answer is not red-alarm), then returns to the Library, which says where it
 * went with Undo (TrashedNotice).
 */

const isTake = (key: string) => key.startsWith('rec-');

export function SessionTitle({ item, onRenamed }: { item: SessionDetail; onRenamed: (name: string) => void }) {
  const save = async (next: string) => {
    const r = isTake(item.key)
      ? ((await api.patch(`/api/recordings/${item.key.slice(4)}`, { name: next })) as { success?: boolean })
      : ((await api.put(`/api/sessions/${item.key}`, { name: next })) as { success?: boolean });
    if (r.success) onRenamed(next);
    return Boolean(r.success);
  };
  // pb keeps g/y/p descenders inside Editable's truncate box at this tight line height.
  return <Editable value={item.name} label="Session name" onSave={save} showPencil className="pb-[0.12em] font-tape-display text-[clamp(2rem,4vw,3.2rem)] font-medium leading-[1.02] tracking-[-0.03em]" />;
}

/** The delete question, in place. `onClose` gives focus back to the menu that opened it. */
function DeleteSession({ item, onClose }: { item: SessionDetail; onClose: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const files = item.takes.reduce((n, t) => n + t.tracks.length, 0);
  const box = useFocusScope(true, () => { if (!busy) onClose(); }, { trap: false, restore: false });

  const remove = async () => {
    setBusy(true); setError('');
    const results = await Promise.all(item.takes.map((t) => api.delete(`/api/recordings/${t.id}`) as Promise<{ success?: boolean }>));
    if (results.every((r) => r.success)) router.replace(`/dashboard/library?show=${item.showId}&trashed=${item.takes.map((t) => t.id).join(',')}`);
    else { setBusy(false); setError('Some takes could not be moved to the Trash. Try again.'); }
  };

  return (
    <div ref={box} role="alertdialog" aria-label="Delete this session" aria-describedby="delete-session-what" className="w-full rounded-[16px] border-[1.5px] border-black bg-white p-4 sm:w-[420px]">
      <p className="text-[15px] font-semibold">Move “{item.name}” to the Trash?</p>
      <p id="delete-session-what" className="mt-1 text-[14px] text-[#4A4E55]">{item.takes.length} take{item.takes.length === 1 ? '' : 's'} and {files} file{files === 1 ? '' : 's'}, with transcripts, moments and edits, wait in the Library Trash for 30 days. Restore them from there, or they are deleted for good.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void remove()} disabled={busy} className={BTN_DANGER_SM}>
          {busy && <Loader2 size={15} className="animate-spin" aria-hidden />} Move to Trash
        </button>
        <button type="button" data-autofocus onClick={onClose} disabled={busy} className={BTN_SECONDARY}>Keep</button>
      </div>
      {error && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{error}</p>}
    </div>
  );
}

/** Move this session (every take) to another show; the shows load when the picker opens. */
function MoveSession({ item, onMoved, onClose }: { item: SessionDetail; onMoved: (show: { id: string; name: string }) => void; onClose: () => void }) {
  const { data, failed, reload } = useLibrary(true);
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const others = (data?.shows ?? []).filter((s) => s.id !== item.showId);

  const move = async (showId: string) => {
    if (!showId) return;
    setState({ busy: true });
    const r = (await api.post(`/api/library/${item.key}/move`, { showId })) as { success?: boolean; message?: string; show?: { id: string; name: string } };
    if (r.show) onMoved(r.show);
    else setState({ busy: false, error: r.message || 'Could not move it.' });
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select aria-label="Move to show" autoFocus disabled={state.busy || !data} value="" onChange={(e) => void move(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}
        className={`rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[14px] ${FOCUS}`}>
        <option value="">{!data ? (failed ? 'Couldn’t load your shows' : 'Loading shows…') : state.busy ? 'Moving…' : others.length ? 'Move to…' : 'No other shows yet'}</option>
        {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {failed && <button type="button" onClick={reload} className={BTN_SECONDARY}>Try again</button>}
      <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
      {state.error && <span role="alert" className="text-[13px] text-[#C42A14]">{state.error}</span>}
    </span>
  );
}

/** The take page header's "..." menu: Move, Engagement, then Delete (red, last). */
export function SessionMore({ item, onMoved }: { item: SessionDetail; onMoved: (show: { id: string; name: string }) => void }) {
  const m = useMenu();
  const [panel, setPanel] = useState<'move' | 'delete' | null>(null);
  const [done, setDone] = useState('');
  const back = useFocusWhen(panel === null);
  const pick = (p: 'move' | 'delete') => () => { m.setOpen(false); setDone(''); setPanel(p); };
  const close = () => setPanel(null);
  const engagement = !isTake(item.key);
  return (
    <div className="relative inline-flex flex-wrap items-start gap-2">
      <button ref={(el) => { m.button.current = el; back.current = el; }} type="button" aria-haspopup="menu" aria-expanded={m.open} aria-label="More actions" title="More" data-testid="session-more"
        onClick={() => m.setOpen((o) => !o)} className={ICON_BTN}>
        <MoreHorizontal size={18} aria-hidden />
      </button>
      {m.open && (
        <div ref={m.box} role="menu" aria-label="More actions" onKeyDown={m.onKeyDown} className={`absolute right-0 top-12 z-30 w-[220px] ${MENU}`}>
          <button role="menuitem" type="button" onClick={pick('move')} className={MENU_ITEM}><FolderInput size={15} aria-hidden /> Move to another show</button>
          {engagement && <Link role="menuitem" href={`/dashboard/engagement/${encodeURIComponent(item.key)}`} data-testid="session-engagement" className={MENU_ITEM}><BarChart3 size={15} aria-hidden /> Engagement</Link>}
          <div className="my-1 h-px bg-[#E3E5E8]" aria-hidden />
          <button role="menuitem" type="button" onClick={pick('delete')} className={`${MENU_ITEM} text-[#C42A14]`}><Trash2 size={15} aria-hidden /> Delete</button>
        </div>
      )}
      {panel === 'move' && <MoveSession item={item} onClose={close} onMoved={(show) => { onMoved(show); setDone(`Moved to ${show.name}.`); close(); }} />}
      {panel === 'delete' && <DeleteSession item={item} onClose={close} />}
      {done && <span role="status" className="self-center text-[13px] text-[#4A4E55]">{done}</span>}
    </div>
  );
}
