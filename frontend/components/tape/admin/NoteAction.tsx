'use client';

import { useState, type ReactNode } from 'react';
import { BTN_DANGER_SM, BTN_PRIMARY_SM, BTN_SECONDARY, INPUT } from '../ui';

/**
 * A staff action that asks why before it runs (Stripe's refund and cancel
 * dialogs: the action, a reason, then one confirm). The first click opens the
 * note in place; the confirm is red only for actions that hurt the account.
 * The note goes into the audit log. Never a native confirm.
 */
export function NoteAction({ label, confirm, danger, needNote = true, extra, onRun }: {
  label: string; confirm?: string; danger?: boolean; needNote?: boolean; extra?: ReactNode;
  onRun: (note: string) => Promise<{ ok: boolean; message?: string }>;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (!open) return <button type="button" className={BTN_SECONDARY} onClick={() => { setOpen(true); setMsg(null); }}>{label}</button>;
  const run = async () => {
    setBusy(true);
    const r = await onRun(note.trim());
    setBusy(false);
    if (r.ok) { setOpen(false); setNote(''); } else setMsg(r.message ?? 'That did not go through.');
  };
  return (
    <div className="w-full space-y-2 rounded-[14px] border-[1.5px] border-black bg-white p-3">
      <p className="text-[14px] font-semibold">{label}</p>
      {extra}
      <input aria-label={`Note for ${label}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={needNote ? 'Why (goes in the audit log)' : 'Note (optional)'} className={INPUT} />
      {msg && <p role="alert" className="text-[13px] text-[#C42A14]">{msg}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={BTN_SECONDARY} onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" className={danger ? BTN_DANGER_SM : BTN_PRIMARY_SM} disabled={busy || (needNote && note.trim().length < 3)} onClick={() => void run()}>{busy ? 'Working' : (confirm ?? label)}</button>
      </div>
    </div>
  );
}
