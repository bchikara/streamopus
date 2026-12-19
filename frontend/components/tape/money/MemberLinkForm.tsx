'use client';

import { useId, useState } from 'react';
import { BTN_SECONDARY, INPUT } from '../ui';
import { askMemberLink } from '@/lib/money/api';

/**
 * "Already a member? Email me my member link" (the creator page and a
 * members-only registration page). The answer is the same whether or not
 * the address is a member, so nobody learns who is.
 */
export function MemberLinkForm({ where }: { where: { creator?: string; webinar?: string } }) {
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();
  const send = async () => {
    setBusy(true);
    const r = await askMemberLink(where, email.trim()).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    setNote(r.ok ? r.value : r.message);
    setBusy(false);
  };
  return (
    <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <label htmlFor={id} className="w-full text-[14px] font-medium">Already a member? We will email your member page link.</label>
      <input id={id} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={`${INPUT} min-w-0 flex-1`} placeholder="you@example.com" autoComplete="email" />
      <button type="submit" disabled={busy} className={BTN_SECONDARY}>Email me my link</button>
      {note && <p role="status" className="w-full text-[14px] text-[#4A4E55]">{note}</p>}
    </form>
  );
}
