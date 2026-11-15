'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { Editable } from '../home/Editable';
import { BTN_SECONDARY, FOCUS } from '../ui';
import type { SessionDetail } from './data';

/**
 * Rename and delete from the session page (moved from the old show page).
 * The title renames in place (click it, like a file name in Finder or
 * Frame.io). Delete asks once, says what goes (every take and its files), and
 * returns to the show in the Library.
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

  const remove = async () => {
    setBusy(true); setError('');
    const results = await Promise.all(item.takes.map((t) => api.delete(`/api/recordings/${t.id}`) as Promise<{ success?: boolean }>));
    if (results.every((r) => r.success)) router.replace(`/dashboard/library?show=${item.showId}`);
    else { setBusy(false); setError('Some takes could not be deleted. Reload and try again.'); }
  };

  if (!asking) return <button type="button" onClick={() => setAsking(true)} className={`${BTN_SECONDARY} text-[#C42A14]`}><Trash2 size={15} aria-hidden /> Delete</button>;
  return (
    <div role="alertdialog" aria-label="Delete this session" className="rounded-[16px] border-[1.5px] border-black bg-white p-4">
      <p className="text-[15px] font-semibold">Delete “{item.name}”?</p>
      <p className="mt-1 text-[14px] text-[#4A4E55]">{item.takes.length} take{item.takes.length === 1 ? '' : 's'} and {files} file{files === 1 ? '' : 's'} are removed for good, with transcripts and moments.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void remove()} disabled={busy} className={`inline-flex items-center gap-1.5 rounded-full border-2 border-black bg-[#FF3B1F] px-4 py-2 text-[14px] font-semibold text-white disabled:opacity-60 ${FOCUS}`}>
          {busy && <Loader2 size={15} className="animate-spin" aria-hidden />} Delete for good
        </button>
        <button type="button" onClick={() => setAsking(false)} disabled={busy} className={BTN_SECONDARY}>Keep it</button>
      </div>
      {error && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{error}</p>}
    </div>
  );
}
