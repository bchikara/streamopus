'use client';

import { useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import { Check, Plus, X } from 'lucide-react';
import { clock } from '@/lib/meeting/files';
import { dueLabel, momentHref, newItemId, replaceItem, type ActionItem, type NoteItem } from '@/lib/meeting/notes';
import { FOCUS } from '../../ui';
import { ReminderBell, type ReminderControl } from './ReminderBell';

/**
 * The editable pieces of the notes (Granola/Notion pattern: the text IS the
 * editor; it looks like text until hovered or focused, no edit mode, no
 * dialog). Action items follow Otter/Linear: a checkbox, an owner picked from
 * the people in the meeting, a due date, and the moment it was said, which
 * opens that line of the transcript.
 */

export interface Person { userId: string; name: string }

const FIELD = `w-full resize-none rounded-[8px] bg-transparent px-1.5 py-0.5 -mx-1.5 outline-none hover:bg-[#F6F7F8] focus:bg-white focus:shadow-[0_0_0_2px_#000] ${FOCUS}`;

export function AutoText({ value, onChange, label, placeholder, className = '', testId }: {
  value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string; testId?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref} rows={1} value={value} aria-label={label} placeholder={placeholder} data-testid={testId}
      onChange={(e) => onChange(e.target.value)} className={`${FIELD} ${className}`}
    />
  );
}

/** The moment it was said, and in which breakout room when it was not the main room. */
export function MomentLink({ meetingId, startMs, lineId, room }: { meetingId: string; startMs?: number; lineId?: string; room?: string }) {
  if (typeof startMs !== 'number') return null;
  const link = (
    <Link href={momentHref(meetingId, startMs, lineId)} scroll={false} aria-label={`Open the transcript at ${clock(startMs)}`}
      className={`shrink-0 rounded px-1 text-[13px] tabular-nums text-[#4A4E55] underline-offset-2 hover:text-black hover:underline ${FOCUS}`}>
      {clock(startMs)}
    </Link>
  );
  if (!room) return link;
  return <span className="inline-flex shrink-0 items-baseline gap-1">{link}<span className="text-[13px] text-[#4A4E55]" data-testid="meeting-item-room">in {room}</span></span>;
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label}
      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[#6B6F76] opacity-0 hover:bg-[#F6F7F8] hover:text-black focus-visible:opacity-100 group-hover:opacity-100 ${FOCUS}`}>
      <X size={14} aria-hidden />
    </button>
  );
}

function AddButton({ label, onClick, testId }: { label: string; onClick: () => void; testId?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId}
      className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[14px] text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black ${FOCUS}`}>
      <Plus size={14} aria-hidden /> {label}
    </button>
  );
}

export function DecisionList({ meetingId, items, canEdit, onChange }: {
  meetingId: string; items: NoteItem[]; canEdit: boolean; onChange: (next: NoteItem[]) => void;
}) {
  return (
    <div>
      {items.length === 0 && <p className="text-[14px] text-[#6B6F76]">No decisions were heard in the transcript.</p>}
      <ul className="space-y-1.5">
        {items.map((d) => (
          <li key={d.id} className="group flex items-start gap-2" data-testid="meeting-decision">
            <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-black" aria-hidden />
            {canEdit
              ? <AutoText value={d.text} label="Decision" onChange={(text) => onChange(replaceItem(items, d.id, { text }))} className="text-[15px]" />
              : <p className="flex-1 text-[15px]">{d.text}</p>}
            <MomentLink meetingId={meetingId} startMs={d.startMs} lineId={d.lineId} room={d.room} />
            {canEdit && <RemoveButton label="Remove decision" onClick={() => onChange(items.filter((x) => x.id !== d.id))} />}
          </li>
        ))}
      </ul>
      {canEdit && <AddButton label="Add a decision" testId="meeting-add-decision" onClick={() => onChange([...items, { id: newItemId('d'), text: '' }])} />}
    </div>
  );
}

function Tick({ done, label, onToggle }: { done: boolean; label: string; onToggle?: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={done} aria-label={label} onClick={onToggle} disabled={!onToggle}
      className={`mt-[3px] grid h-5 w-5 shrink-0 place-items-center rounded-[6px] border-[1.5px] border-black disabled:opacity-50 ${done ? 'bg-[#C7F000]' : 'bg-white hover:bg-[#F6F7F8]'} ${FOCUS}`}>
      {done && <Check size={14} strokeWidth={3} aria-hidden />}
    </button>
  );
}

function OwnerPick({ a, people, onPick }: { a: ActionItem; people: Person[]; onPick: (p: Person | null) => void }) {
  const known = a.ownerUserId && people.some((p) => p.userId === a.ownerUserId);
  return (
    <select
      aria-label="Owner" value={known ? a.ownerUserId : ''} data-testid="meeting-action-owner"
      onChange={(e) => onPick(people.find((p) => p.userId === e.target.value) ?? null)}
      className={`max-w-[160px] rounded-full border-[1.5px] border-[#E3E5E8] bg-white px-2 py-0.5 text-[13px] hover:border-black ${FOCUS}`}
    >
      <option value="">{a.owner && !known ? a.owner : 'No owner'}</option>
      {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
    </select>
  );
}

function ActionMeta({ a, people, canEdit, onChange, remind }: {
  a: ActionItem; people: Person[]; canEdit: boolean; onChange: (patch: Partial<ActionItem>) => void; remind?: ReminderControl;
}) {
  if (!canEdit) {
    return (
      <p className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-[#4A4E55]">
        <span>{a.owner ?? 'No owner'}</span>
        {a.due && <span>Due {dueLabel(a.due)}</span>}
      </p>
    );
  }
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      <OwnerPick a={a} people={people} onPick={(p) => onChange(p ? { owner: p.name, ownerUserId: p.userId } : { owner: undefined, ownerUserId: undefined })} />
      <label className="inline-flex items-center gap-1 text-[13px] text-[#4A4E55]">
        Due
        <input type="date" value={a.due ?? ''} aria-label="Due date" data-testid="meeting-action-due"
          onChange={(e) => onChange({ due: e.target.value || undefined, dueText: undefined })}
          className={`rounded-full border-[1.5px] border-[#E3E5E8] bg-white px-2 py-0.5 text-[13px] text-black hover:border-black ${FOCUS}`} />
      </label>
      {a.dueText && <span className="text-[12px] text-[#6B6F76]">said “{a.dueText}”</span>}
      {remind && <ReminderBell a={a} control={remind} />}
    </div>
  );
}

export function ActionList({ meetingId, items, people, canEdit, onChange, onTick, remind }: {
  meetingId: string; items: ActionItem[]; people: Person[]; canEdit: boolean;
  /** Absent: the reader cannot tick (a meeting with breakout rooms shows them notes from their own rooms only). */
  onChange: (next: ActionItem[]) => void; onTick?: (id: string, done: boolean) => void;
  /** The host's due-date reminders (ReminderBell.tsx); absent for readers. */
  remind?: ReminderControl;
}) {
  const open = items.filter((a) => !a.done).length;
  return (
    <div>
      <p className="mb-2 text-[13px] text-[#4A4E55]" role="status">{items.length === 0 ? 'Nobody took on a task in the transcript.' : `${open} open of ${items.length}`}</p>
      <ul className="space-y-3">
        {items.map((a) => (
          <li key={a.id} className="group flex items-start gap-3" data-testid="meeting-action">
            <Tick done={a.done} label={a.done ? `Mark not done: ${a.text}` : `Mark done: ${a.text}`} onToggle={onTick ? () => onTick(a.id, !a.done) : undefined} />
            <div className="min-w-0 flex-1">
              <div className="flex items-start gap-2">
                {canEdit
                  ? <AutoText value={a.text} label="Action item" onChange={(text) => onChange(replaceItem(items, a.id, { text }))} className={`text-[15px] ${a.done ? 'text-[#6B6F76] line-through' : ''}`} />
                  : <p className={`flex-1 text-[15px] ${a.done ? 'text-[#6B6F76] line-through' : ''}`}>{a.text}</p>}
                <MomentLink meetingId={meetingId} startMs={a.startMs} lineId={a.lineId} room={a.room} />
                {canEdit && <RemoveButton label="Remove action item" onClick={() => onChange(items.filter((x) => x.id !== a.id))} />}
              </div>
              <ActionMeta a={a} people={people} canEdit={canEdit} remind={remind} onChange={(patch) => onChange(replaceItem(items, a.id, patch))} />
            </div>
          </li>
        ))}
      </ul>
      {canEdit && <AddButton label="Add an action item" testId="meeting-add-action" onClick={() => onChange([...items, { id: newItemId('a'), text: '', done: false }])} />}
    </div>
  );
}
