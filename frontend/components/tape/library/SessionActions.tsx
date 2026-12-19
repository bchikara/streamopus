'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FolderInput, Loader2, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { Editable } from '../home/Editable';
import { BTN_DANGER_SM, BTN_SECONDARY, FOCUS } from '../ui';
import { useFocusScope, useFocusWhen } from '@/lib/a11y/useFocusScope';
import { useLibrary, type SessionDetail } from './data';

/**
 * Rename, move to another show and delete from the session page (moved from
 * the old show page).
 * The title renames in place (click it, like a file name in Finder or
 * Frame.io). Delete asks once, says what goes (every take and its files) and
 * that it waits in the Trash for 30 days (Google Drive, Descript: delete is
 * undoable, so the answer is not red-alarm), then returns to the Library,
 * which says where it went with Undo (TrashedNotice).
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
  return <Editable value={item.name} label="Session name" onSave={save} showPencil className="font-tape-display text-[clamp(2rem,4vw,3.2rem)] font-medium leading-[1.02] tracking-[-0.03em]" />;
}

export function DeleteSession({ item }: { item: SessionDetail }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const files = item.takes.reduce((n, t) => n + t.tracks.length, 0);
  const back = useFocusWhen(!asking);
  const box = useFocusScope(asking, () => { if (!busy) setAsking(false); }, { trap: false, restore: false });

  const remove = async () => {
    setBusy(true); setError('');
    const results = await Promise.all(item.takes.map((t) => api.delete(`/api/recordings/${t.id}`) as Promise<{ success?: boolean }>));
    if (results.every((r) => r.success)) router.replace(`/dashboard/library?show=${item.showId}&trashed=${item.takes.map((t) => t.id).join(',')}`);
    else { setBusy(false); setError('Some takes could not be moved to the Trash. Try again.'); }
  };

  if (!asking) return <button ref={back} type="button" onClick={() => setAsking(true)} className={`${BTN_SECONDARY} text-[#C42A14]`}><Trash2 size={15} aria-hidden /> Delete</button>;
  return (
    <div ref={box} role="alertdialog" aria-label="Delete this session" aria-describedby="delete-session-what" className="rounded-[16px] border-[1.5px] border-black bg-white p-4">
      <p className="text-[15px] font-semibold">Move “{item.name}” to the Trash?</p>
      <p id="delete-session-what" className="mt-1 text-[14px] text-[#4A4E55]">{item.takes.length} take{item.takes.length === 1 ? '' : 's'} and {files} file{files === 1 ? '' : 's'}, with transcripts, moments and edits, wait in the Library Trash for 30 days. Restore them from there, or they are deleted for good.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void remove()} disabled={busy} className={BTN_DANGER_SM}>
          {busy && <Loader2 size={15} className="animate-spin" aria-hidden />} Move to Trash
        </button>
        <button type="button" data-autofocus onClick={() => setAsking(false)} disabled={busy} className={BTN_SECONDARY}>Keep</button>
      </div>
      {error && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{error}</p>}
    </div>
  );
}

/** Move this session (every take) to another show; the shows load only when asked. */
export function MoveSession({ item, onMoved }: { item: SessionDetail; onMoved: (show: { id: string; name: string }) => void }) {
  const [open, setOpen] = useState(false);
  const { data, failed, reload } = useLibrary(open);
  const [state, setState] = useState<{ busy: boolean; error?: string; done?: string }>({ busy: false });
  const others = (data?.shows ?? []).filter((s) => s.id !== item.showId);
  const back = useFocusWhen(!open);

  const move = async (showId: string) => {
    if (!showId) return;
    setState({ busy: true });
    const r = (await api.post(`/api/library/${item.key}/move`, { showId })) as { success?: boolean; message?: string; show?: { id: string; name: string } };
    if (r.show) { onMoved(r.show); setState({ busy: false, done: `Moved to ${r.show.name}.` }); setOpen(false); }
    else setState({ busy: false, error: r.message || 'Could not move it.' });
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {open ? (
        <select aria-label="Move to show" autoFocus disabled={state.busy || !data} value="" onChange={(e) => void move(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); } }}
          className={`rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[14px] ${FOCUS}`}>
          <option value="">{!data ? (failed ? 'Couldn’t load your shows' : 'Loading shows…') : state.busy ? 'Moving…' : others.length ? 'Move to…' : 'No other shows yet'}</option>
          {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ) : (
        <button ref={back} type="button" onClick={() => { setOpen(true); setState({ busy: false }); }} className={BTN_SECONDARY}><FolderInput size={15} aria-hidden /> Move</button>
      )}
      {open && failed && <button type="button" onClick={reload} className={BTN_SECONDARY}>Try again</button>}
      {state.done && <span role="status" className="text-[13px] text-[#4A4E55]">{state.done}</span>}
      {state.error && <span role="alert" className="text-[13px] text-[#C42A14]">{state.error}</span>}
    </span>
  );
}
