'use client';

import { useCallback, useEffect, useState } from 'react';
import { Droplets, Loader2 } from 'lucide-react';
import { BTN_SECONDARY, CHIP, FOCUS } from '../ui';
import { cancelDrip, listDrips, moveDripItem, type Drip } from '@/lib/social/dripApi';
import { PlatformMark } from './PlatformMark';

/**
 * Active drips above the post list: each one a card with its clips in time
 * order, a time that can be moved in place, and "Cancel drip" for the whole
 * set (Buffer's queue keeps one place to change a series of posts). Posts
 * already sending or sent are left alone; the card says how many waited.
 */

const local = (iso: string): string => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function DripCard({ d, onChanged }: { d: Drip; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [confirm, setConfirm] = useState(false);
  const run = async (fn: () => Promise<{ ok: boolean; message?: string }>) => {
    setBusy(true); setProblem('');
    const r = await fn();
    setBusy(false);
    if (!r.ok) setProblem(r.message ?? 'That did not work.'); else onChanged();
  };
  const waiting = d.items.reduce((n, it) => n + it.posts.filter((p) => p.status === 'scheduled' || p.status === 'waiting').length, 0);
  return (
    <li className="rounded-[20px] border-2 border-black bg-white p-4 shadow-[0_4px_0_0_#000]" data-testid="drip-card">
      <div className="flex flex-wrap items-center gap-2">
        <Droplets size={16} aria-hidden />
        <p className="text-[15px] font-semibold">{d.name}</p>
        <span className={CHIP}>{waiting} waiting</span>
        {confirm
          ? <button type="button" disabled={busy} onClick={() => { void run(async () => { const r = await cancelDrip(d.id); return r.ok ? { ok: true } : r; }); }} className={`ml-auto rounded-full px-3 py-1.5 text-[14px] font-medium text-[#C42A14] hover:bg-[#FFF1EE] ${FOCUS}`} data-testid="drip-cancel-yes">{busy && <Loader2 size={14} className="mr-1 inline animate-spin" />}Yes, cancel {waiting} posts</button>
          : <button type="button" onClick={() => setConfirm(true)} className={`ml-auto ${BTN_SECONDARY}`} data-testid="drip-cancel">Cancel drip</button>}
      </div>
      <ol className="mt-3 space-y-2">
        {d.items.map((it) => (
          <li key={it.clipId} className="flex flex-wrap items-center gap-2 text-[14px]">
            <span className="min-w-[8rem] flex-1 truncate">{it.name}</span>
            {it.posts.map((p) => <PlatformMark key={p.id} platform={p.platform} size={20} />)}
            <input type="datetime-local" aria-label={`Time for ${it.name}`} defaultValue={local(it.at)} disabled={busy}
              onBlur={(e) => { const v = e.target.value; if (v && new Date(v).toISOString() !== it.at) void run(() => moveDripItem(d.id, it.clipId, new Date(v).toISOString())); }}
              className="rounded-[10px] border border-[#C9CDD2] px-2 py-1 text-[13px]" />
          </li>
        ))}
      </ol>
      {problem && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">{problem}</p>}
    </li>
  );
}

export function DripsPanel({ version }: { version: number }) {
  const [drips, setDrips] = useState<Drip[]>([]);
  const load = useCallback(() => { void listDrips().then((r) => { if (r.ok) setDrips(r.value); }); }, []);
  useEffect(() => { load(); }, [load, version]);
  if (!drips.length) return null;
  return (
    <section aria-label="Drips" className="mt-8">
      <h2 className="mb-3 text-[15px] font-semibold">Drips</h2>
      <ul className="space-y-3">{drips.map((d) => <DripCard key={d.id} d={d} onChanged={load} />)}</ul>
    </section>
  );
}
