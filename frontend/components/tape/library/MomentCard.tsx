'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ClipDownload } from '../clips/ClipFile';
import { ClipReview } from '../clips/ClipReview';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '../ui';
import type { Moment } from './data';
import { AudiogramFromMoment } from './MomentAudiogram';
import { PublishButton } from '../publish/PublishButton';
import type { MomentActions } from './useMomentActions';
import { clock } from '@/lib/clips/directView';

/**
 * One moment in a session's queue (Linear's inbox row): what it is, where it
 * sits, why it was picked (the `why` slot), and Preview / Skip / Keep, then
 * Download / Publish / Thumbnail once cut. Shared by Cue's picks and the clips
 * Find clips found, so both behave the same.
 */

function Status({ m, a, stale }: { m: Moment; a: MomentActions; stale: boolean }) {
  const audiogram = m.kind === 'audiogram';
  if (m.status === 'discarded') {
    return <><span className="text-[14px] text-[#6B6F76]">Skipped</span><button type="button" onClick={() => a.undo(m)} className={`rounded-full px-3 py-1.5 text-[14px] font-medium underline ${FOCUS}`}>Undo</button></>;
  }
  if (m.status === 'rendering' || m.status === 'queued') {
    return <span className="text-[14px] text-[#4A4E55]">{audiogram ? 'Making it now' : 'Kept, cutting it now'}{a.made[m.id] !== undefined ? ` (${Math.round(a.made[m.id] * 100)}%)` : ''}</span>;
  }
  if (m.status === 'ready') {
    return (
      <>
        <span className="rounded-full bg-[#C7F000] px-3 py-1 text-[13px] font-medium">{audiogram ? (stale ? 'Made before your last change' : 'Made') : stale ? 'Cut before your last change' : 'Kept and cut'}</span>
        {stale && <button type="button" onClick={() => { void a.keep(m); }} className={BTN_SECONDARY}>{audiogram ? 'Make it again' : 'Cut it again'}</button>}
        <ClipDownload clipId={m.id} shapes={a.files[m.id] ?? m.files} />
        <PublishButton source={{ kind: 'clip', id: m.id }} />
        <Link href={`/dashboard/thumbnail/clip/${m.id}`} data-testid="clip-thumbnail" className={BTN_SECONDARY}>Thumbnail</Link>
      </>
    );
  }
  if (m.status === 'error') {
    return <><span className="text-[14px] font-medium text-[#C42A14]">{audiogram ? 'Couldn’t make this one' : 'Couldn’t cut this one'}</span><button type="button" onClick={() => { void a.keep(m); }} className={BTN_SECONDARY}>Try again</button></>;
  }
  return null;
}

export function MomentCard({ m, a, takeNo, others, onAdd, label, why }: {
  m: Moment; a: MomentActions; takeNo: number; others: number; onAdd?: (m: Moment) => void;
  /** The label chip row above the time (Cue's picks). */
  label?: ReactNode;
  /** Why it was picked: the reason pills, the matched lines. */
  why?: ReactNode;
}) {
  const at = a.edits[m.id] ?? m;
  const open = a.openId === m.id;
  const stale = m.status === 'ready' && (a.edits[m.id]?.stale ?? m.outOfDate ?? false);
  return (
    <li data-testid="moment" data-clip-id={m.id} className={`rounded-[16px] border border-[#E3E5E8] p-4 ${m.status === 'discarded' ? 'opacity-60' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="block font-medium">{m.kind === 'audiogram' && <span className="mr-2 rounded-full bg-[#F6F7F8] px-2 py-0.5 align-middle text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">Audiogram</span>}{m.title}</span>
          {label}
          <span className="text-[14px] text-[#6B6F76]">Take {takeNo} · {clock(at.startSec)} to {clock(at.endSec)} · {Math.round(at.endSec - at.startSec)} sec</span>
          {why}
        </div>
        <span className="flex flex-wrap items-center gap-2">
          {m.status !== 'discarded' && <button type="button" aria-expanded={open} onClick={() => a.setOpenId(open ? null : m.id)} className={BTN_SECONDARY}>{open ? 'Close preview' : 'Preview'}</button>}
          {m.status === 'suggested' && <>
            <button type="button" onClick={() => a.skip(m)} className={BTN_SECONDARY}>Skip</button>
            <button type="button" onClick={() => { void a.keep(m); }} className={BTN_PRIMARY_SM}>{m.kind === 'audiogram' ? 'Make it' : 'Keep'}</button>
          </>}
          {onAdd && m.kind !== 'audiogram' && m.status !== 'discarded' && <AudiogramFromMoment moment={m} onMade={onAdd} />}
          <Status m={m} a={a} stale={stale} />
        </span>
      </div>
      {open && (
        <div className="mt-4 max-w-[640px]">
          <ClipReview ref={a.review} clipId={m.id} others={others} onClip={a.edited} />
        </div>
      )}
    </li>
  );
}

/** Why Cue picked it, as small plain pills ("laughter", "strong opening line"). */
export function ReasonPills({ reasons, testId = 'moment-reasons' }: { reasons?: string[]; testId?: string }) {
  if (!reasons?.length) return null;
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5" data-testid={testId}>
      <span className="sr-only">Picked for</span>
      {reasons.slice(0, 4).map((r) => <span key={r} className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">{r}</span>)}
    </span>
  );
}
