'use client';

import { useState } from 'react';
import { Bell, BellOff, BellRing } from 'lucide-react';
import { reminderBlocker, reminderLabel, todayIso, type RemindableItem, type ReminderView } from '@/lib/meeting/followUp';
import { FOCUS } from '../../ui';

/**
 * A due-date reminder on one action item (Todoist and Fellow pattern: the
 * bell sits on the task itself, off until you turn it on, and says what it
 * will do: email the owner at 9:00 on the due day). When it cannot be set
 * (no date, no owner, done) the bell is dimmed and says why instead of
 * failing after a click. A refusal from the server shows beside it, calmly.
 */

export interface ReminderControl { list: ReminderView[]; onRemind: (actionId: string, on: boolean) => Promise<string | null> }

export function ReminderBell({ a, control }: { a: RemindableItem; control: ReminderControl }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const pending = control.list.find((x) => x.actionId === a.id && !x.sentAt);
  const live = pending && a.due && !a.done ? pending : undefined;
  const sent = live ? undefined : control.list.find((x) => x.actionId === a.id && x.sentAt);
  const blocker = live || sent ? null : reminderBlocker(a, todayIso());
  const label = blocker ?? reminderLabel(a, live ?? sent);
  const toggle = async () => {
    setBusy(true); setNote('');
    const err = await control.onRemind(a.id, !live);
    setBusy(false);
    if (err) setNote(err);
  };
  const Icon = sent ? BellRing : live ? Bell : BellOff;
  return (
    <span className="inline-flex items-center gap-1.5">
      <button type="button" aria-pressed={Boolean(live)} aria-label={label} title={label} disabled={busy || Boolean(blocker) || Boolean(sent)} onClick={() => void toggle()}
        data-testid="meeting-action-remind"
        className={`inline-flex items-center gap-1 rounded-full border-[1.5px] px-2 py-0.5 text-[13px] ${live ? 'border-black bg-[#C7F000] text-black' : 'border-[#E3E5E8] bg-white text-[#4A4E55] hover:border-black'} disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-[#E3E5E8] ${FOCUS}`}>
        <Icon size={13} aria-hidden /> {sent ? 'Reminded' : live ? 'Reminder on' : 'Remind'}
      </button>
      {note && <span role="status" className="text-[12px] text-[#4A4E55]">{note}</span>}
    </span>
  );
}
