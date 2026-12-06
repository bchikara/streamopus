'use client';

import { AlertCircle, Check, CloudUpload } from 'lucide-react';
import { safetyLine, uploadLine, type RecapPerson } from '@/lib/recap/recapView';

/**
 * "Is it safe?" first, per person and in place: Riverside's post-recording
 * screen lists each participant's upload with its own bar, and Descript's
 * room shows the producer who is still saving. The headline resolves to
 * "Every recording is safe" (the resolved state people remember); red only
 * for a real failure. Never blocks the rest of the page.
 */

const ROLE: Record<RecapPerson['role'], string> = { host: 'Host', producer: 'Producer', guest: 'Guest' };

function Bar({ percent, name }: { percent: number | null; name: string }) {
  const value = percent ?? 0;
  return (
    <div role="progressbar" aria-label={`${name}'s upload`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}
      className="mt-2 h-2 w-full overflow-hidden rounded-full border border-black bg-white">
      <div className={`h-full bg-[#C7F000] transition-[width] duration-700 ease-out ${percent === null ? 'w-1/3 animate-pulse' : ''}`} style={percent === null ? undefined : { width: `${Math.max(3, value)}%` }} />
    </div>
  );
}

function Row({ p }: { p: RecapPerson }) {
  const u = p.upload;
  const tone = !u || u.state === 'not-recorded' ? 'text-[#6B6F76]' : u.state === 'failed' ? 'text-[#C42A14]' : u.state === 'saved' ? 'text-black' : 'text-[#4A4E55]';
  return (
    <li data-testid="recap-person" data-state={u?.state ?? 'not-recorded'} className="px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[16px] font-medium">{p.name}</span>
          <span className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[12px] font-medium text-[#4A4E55]">{ROLE[p.role]}</span>
        </span>
        <span className={`flex items-center gap-1.5 text-[14px] tabular-nums ${tone}`}>
          {u?.state === 'saved' && <span className="grid h-5 w-5 place-items-center rounded-full border border-black bg-[#C7F000]"><Check size={12} strokeWidth={3} aria-hidden /></span>}
          {u?.state === 'failed' && <AlertCircle size={15} aria-hidden />}
          {uploadLine(u)}
        </span>
      </div>
      {u?.state === 'uploading' && <Bar percent={u.percent} name={p.name} />}
    </li>
  );
}

export function RecapPeople({ people }: { people: RecapPerson[] }) {
  const head = safetyLine(people);
  return (
    <section aria-labelledby="recap-safe" className="rounded-[20px] border-2 border-black bg-white shadow-[0_4px_0_0_#000]">
      <div className="flex items-start gap-3 border-b border-[#E3E5E8] px-4 py-4 sm:px-5">
        <span aria-hidden className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-black ${head.tone === 'safe' ? 'bg-[#C7F000]' : head.tone === 'failed' ? 'bg-[#FF3B1F] text-white' : 'bg-white'}`}>
          {head.tone === 'safe' ? <Check size={16} strokeWidth={3} /> : head.tone === 'failed' ? <AlertCircle size={16} /> : <CloudUpload size={16} />}
        </span>
        <div className="min-w-0">
          <h2 id="recap-safe" className="font-tape-display text-[22px] font-medium leading-tight">Recording</h2>
          <p data-testid="recap-safety" aria-live="polite" className="mt-0.5 text-[15px] text-[#4A4E55]">{head.text}</p>
        </div>
      </div>
      <ul className="divide-y divide-[#E3E5E8]" aria-label="Who joined">
        {people.map((p) => <Row key={p.id} p={p} />)}
      </ul>
    </section>
  );
}
