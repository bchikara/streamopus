'use client';

import { useState } from 'react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT } from '../ui';
import { asLoadError } from '@/lib/net/loadError';
import { postNotice, resolveNotice, type NoticeLevel, type StaffNotice } from '@/lib/support/inboxApi';

/**
 * The status notice, posted from the inbox (Statuspage / Instatus: the team
 * writes one plain sentence; the public page and support chat show it). One
 * at a time: posting replaces the last; Resolved keeps it in the history.
 */

const LEVELS: Array<{ id: NoticeLevel; label: string }> = [
  { id: 'degraded', label: 'Something is slow or partly broken' },
  { id: 'outage', label: 'Something is down' },
  { id: 'maintenance', label: 'Planned maintenance' },
];

export function NoticeEditor({ notice, onChanged }: { notice: StaffNotice | null; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [level, setLevel] = useState<NoticeLevel>('degraded');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); setEditing(false); setBody(''); onChanged(); } catch (e) { setError(asLoadError(e).message || 'Not saved'); } finally { setBusy(false); }
  };

  return (
    <section aria-labelledby="notice-title" className="rounded-[16px] bg-[#F6F7F8] p-3 text-[13px]">
      <h2 id="notice-title" className="font-semibold">Status notice</h2>
      {notice ? (
        <>
          <p className="mt-1 flex items-start gap-2">
            <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${notice.level === 'outage' ? 'bg-[#FF3B1F]' : 'bg-black'}`} />
            <span>{notice.body}</span>
          </p>
          <button type="button" disabled={busy} onClick={() => void act(resolveNotice)} className={`${BTN_SECONDARY} mt-2 !py-1 !text-[13px]`}>Mark resolved</button>
        </>
      ) : !editing && (
        <>
          <p className="mt-1 text-[#4A4E55]">Nothing posted. <a href="/status" target="_blank" rel="noopener" className="underline">Status page</a></p>
          <button type="button" onClick={() => setEditing(true)} className={`${BTN_SECONDARY} mt-2 !py-1 !text-[13px]`}>Post a notice</button>
        </>
      )}
      {editing && (
        <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); void act(() => postNotice(level, body)); }}>
          <label className="sr-only" htmlFor="notice-level">Level</label>
          <select id="notice-level" value={level} onChange={(e) => setLevel(e.target.value as NoticeLevel)} className={`${INPUT} !rounded-full !py-1.5 !text-[13px]`}>
            {LEVELS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
          <label className="sr-only" htmlFor="notice-body">Notice</label>
          <textarea id="notice-body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={500} rows={3} placeholder="Uploads are slow. Recordings are safe and will finish." className={`${INPUT} resize-none !text-[13px]`} />
          <p role="alert" className="text-[#FF3B1F]">{error}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(false)} className={`${BTN_SECONDARY} !py-1 !text-[13px]`}>Cancel</button>
            <button type="submit" disabled={busy || !body.trim()} className={BTN_PRIMARY_SM}>Post</button>
          </div>
        </form>
      )}
    </section>
  );
}
