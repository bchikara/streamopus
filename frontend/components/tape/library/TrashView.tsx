'use client';

import { useCallback, useEffect, useState } from 'react';
import { Brain, CalendarDays, Clapperboard, FolderOpen, Loader2, Mic, MessagesSquare, RotateCcw, Scissors, Send, Trash2 } from 'lucide-react';
import { BTN_DANGER_SM, BTN_SECONDARY, LIST_CARD } from '../ui';
import { EmptyState } from '../states/EmptyState';
import { RowsSkeleton } from '../states/Skeleton';
import { trashApi, type TrashItem, type TrashList } from '@/lib/trash/api';
import { sizeOf, trashLine } from '@/lib/trash/view';
import { useFocusScope, useFocusWhen } from '@/lib/a11y/useFocusScope';

/**
 * Library > Trash. Pattern from Google Drive's Trash, Descript's and
 * Riverside's 30-day recovery: deleting never asks twice and never loses
 * work; the Trash is its own place in the Library, every row says when it
 * goes for good ("Deletes in 12 days"), Restore is one click and puts it back
 * where it was (a take brings its edits), and only "Delete forever" is the
 * red, second-step confirm (Linear/GitHub destructive pattern). Storage is
 * said honestly: items here still count until they are gone (Drive does the
 * same). Viewers have no Trash. Resolved state: the row leaves with a calm
 * "Restored" line, not a toast that hides.
 */

const ICON: Record<string, typeof Clapperboard> = { take: Clapperboard, edit: Scissors, episode: Mic, show: FolderOpen, session: CalendarDays, post: Send, meeting: MessagesSquare, memory: Brain };

/** Where a restored item went back to, in the screen's words. */
const BACK_TO: Record<string, string> = { take: 'the Library', edit: 'the Library', episode: 'its podcast', show: 'the Library', session: 'the Schedule', post: 'Publish, on its way again', meeting: 'Meetings', memory: 'your memory' };

function PurgeConfirm({ item, busy, onYes, onNo }: { item: TrashItem; busy: boolean; onYes: () => void; onNo: () => void }) {
  const box = useFocusScope(true, onNo, { trap: false, restore: false });
  return (
    <div ref={box} role="alertdialog" aria-label={`Delete ${item.name} forever`} className="flex flex-wrap items-center gap-2 text-[14px]">
      <span className="min-w-0 flex-1">Delete “{item.name}” forever? {item.withEdits ? 'Its edits and ' : 'Its '}files are removed and cannot be brought back.</span>
      <button type="button" onClick={onYes} disabled={busy} className={BTN_DANGER_SM}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Delete forever</button>
      <button type="button" data-autofocus onClick={onNo} disabled={busy} className={BTN_SECONDARY}>Keep</button>
    </div>
  );
}

function Row({ item, onDone }: { item: TrashItem; onDone: (note: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<'' | 'restore' | 'purge'>('');
  const [error, setError] = useState('');
  const back = useFocusWhen(!asking);
  const Icon = ICON[item.kind] ?? Clapperboard;
  const restore = async () => {
    setBusy('restore'); setError('');
    const r = await trashApi.restore(item.kind, item.id);
    setBusy('');
    if (r.ok) onDone(`Restored “${item.name}”. It is back in ${BACK_TO[item.kind] ?? 'its place'}.`); else setError(r.message);
  };
  const purge = async () => {
    setBusy('purge'); setError('');
    const r = await trashApi.purge(item.kind, item.id);
    setBusy('');
    if (r.ok) onDone(`“${item.name}” was deleted forever.`); else { setAsking(false); setError(r.message); }
  };
  return (
    <li className="px-4 py-3" data-testid={`trash-row-${item.id}`}>
      {asking ? <PurgeConfirm item={item} busy={busy === 'purge'} onYes={() => void purge()} onNo={() => setAsking(false)} /> : (
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#F6F7F8] text-[#4A4E55]" aria-hidden><Icon size={18} /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[16px] font-medium">{item.name}</p>
            <p className="text-[14px] text-[#4A4E55]">{trashLine(item)}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={() => void restore()} disabled={Boolean(busy)} className={BTN_SECONDARY} aria-label={`Restore ${item.name}`}>
              {busy === 'restore' ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <RotateCcw size={15} aria-hidden />} Restore
            </button>
            {item.canPurge && <button ref={back} type="button" onClick={() => setAsking(true)} disabled={Boolean(busy)} className={`${BTN_SECONDARY} text-[#C42A14]`} aria-label={`Delete ${item.name} forever`}>Delete forever</button>}
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">{error}</p>}
    </li>
  );
}

function EmptyTrash({ list, onDone }: { list: TrashList; onDone: (note: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const can = list.items.filter((i) => i.canPurge).length;
  if (!can) return null;
  const go = async () => {
    setBusy(true); setError('');
    const r = await trashApi.empty();
    setBusy(false); setAsking(false);
    if (r.ok) onDone(r.body.kept ? `Deleted ${r.body.deleted} forever. ${r.body.kept} deleted by others stay until an owner or admin removes them.` : `The Trash is empty: ${r.body.deleted} deleted forever.`);
    else setError(r.message);
  };
  if (!asking) return <button type="button" onClick={() => setAsking(true)} className={`${BTN_SECONDARY} text-[#C42A14]`}><Trash2 size={15} aria-hidden /> Empty Trash</button>;
  return (
    <div role="alertdialog" aria-label="Empty the Trash" className="flex flex-wrap items-center gap-2 text-[14px]">
      <span>Delete {can} item{can === 1 ? '' : 's'} forever?</span>
      <button type="button" onClick={() => void go()} disabled={busy} className={BTN_DANGER_SM}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Empty Trash</button>
      <button type="button" autoFocus onClick={() => setAsking(false)} disabled={busy} className={BTN_SECONDARY}>Keep</button>
      {error && <span role="alert" className="text-[#C42A14]">{error}</span>}
    </div>
  );
}

export function TrashView() {
  const [list, setList] = useState<TrashList | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    const r = await trashApi.list();
    if (r.ok) { setList(r.body); setError(''); } else setError(r.message);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const done = (line: string) => { setNote(line); void load(); };

  if (error && !list) return <div className="mt-10"><EmptyState title="The Trash could not load." body={error} action={<button type="button" onClick={() => void load()} className={BTN_SECONDARY}>Try again</button>} /></div>;
  if (!list) return <div className="mt-10"><RowsSkeleton label="Loading the Trash" rows={3} /></div>;
  if (!list.allowed) return <div className="mt-10"><EmptyState title="No Trash for viewers." body="Only editors, admins and the owner can delete, so only they have a Trash in this workspace." /></div>;
  return (
    <section aria-label="Trash" className="mt-10 space-y-4" data-testid="trash-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[640px] text-[15px] text-[#4A4E55]">Deleted shows, takes, edits, sessions, posts not yet out, meetings, memory and podcast episodes stay here for {list.days} days, then they are deleted forever. While here, their scheduled posts and reminders wait. They still count toward your storage{list.sizeBytes ? ` (${sizeOf(list.sizeBytes)} now)` : ''} until then.</p>
        <EmptyTrash list={list} onDone={done} />
      </div>
      {note && <p role="status" className="text-[14px] text-[#4A4E55]">{note}</p>}
      {list.items.length === 0
        ? <EmptyState icon={<Trash2 size={18} />} title="The Trash is empty." body={`Anything you delete waits here for ${list.days} days, so you can bring it back.`} />
        : <ul className={LIST_CARD}>{list.items.map((i) => <Row key={`${i.kind}-${i.id}`} item={i} onDone={done} />)}</ul>}
    </section>
  );
}

/**
 * The line on the Library after a session went to the Trash (Drive's "Moved
 * to trash. Undo"): says where it went and offers Undo in place; it stays
 * until dismissed by leaving the page, never times out on someone reading.
 */
export function TrashedNotice({ ids, onUndone, onOpenTrash }: { ids: string[]; onUndone: () => void; onOpenTrash: () => void }) {
  const [state, setState] = useState<'shown' | 'busy' | 'undone' | 'error'>('shown');
  const undo = async () => {
    setState('busy');
    const results = await Promise.all(ids.map((id) => trashApi.restore('take', id)));
    if (results.every((r) => r.ok)) { setState('undone'); onUndone(); } else setState('error');
  };
  if (!ids.length) return null;
  return (
    <div role="status" className="mt-6 flex flex-wrap items-center gap-3 rounded-[16px] bg-[#F6F7F8] px-4 py-3 text-[15px]">
      <span className="min-w-0 flex-1">
        {state === 'undone' ? 'Restored. It is back in the Library.' : state === 'error' ? 'Could not undo. Restore it from the Trash.' : `Moved ${ids.length === 1 ? 'the take' : `${ids.length} takes`} to the Trash. You can restore ${ids.length === 1 ? 'it' : 'them'} for 30 days.`}
      </span>
      {state !== 'undone' && <button type="button" onClick={() => void undo()} disabled={state === 'busy'} className={BTN_SECONDARY}>{state === 'busy' && <Loader2 size={15} className="animate-spin" aria-hidden />} Undo</button>}
      <button type="button" onClick={onOpenTrash} className={BTN_SECONDARY}><Trash2 size={15} aria-hidden /> Open Trash</button>
    </div>
  );
}
