'use client';

import { api } from '@/lib/api';
import type { Moment, SessionTake } from './data';

/**
 * Moments Cue found in this session, as a queue you clear (Linear's inbox,
 * not a gallery). Keep sends a moment to be cut; Skip hides it and can be
 * undone. Ranked by Cue's pick, but no score is shown: users don't trust
 * virality numbers (research need 4).
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function SessionMoments({ clips, takes, onChange }: { clips: Moment[]; takes: SessionTake[]; onChange: (id: string, status: string) => void }) {
  const takeNo = (id: string) => takes.findIndex((t) => t.id === id) + 1;
  const keep = (m: Moment) => {
    onChange(m.id, 'rendering');
    void api.post(`/api/clips/${m.id}/render`, {}).then((r) => { if (!r.success) onChange(m.id, 'error'); });
  };
  const skip = (m: Moment) => { onChange(m.id, 'discarded'); void api.patch(`/api/clips/${m.id}`, { status: 'discarded' }); };
  const undo = (m: Moment) => { onChange(m.id, 'suggested'); void api.patch(`/api/clips/${m.id}`, { status: 'suggested' }); };

  if (clips.length === 0) {
    return <p className="rounded-[16px] border border-[#E3E5E8] p-5 text-[15px] text-[#4A4E55]">No moments yet. Cue looks for them once the transcript is ready.</p>;
  }
  const waiting = clips.filter((c) => c.status === 'suggested').length;
  return (
    <div>
      <p className="mb-3 text-[15px] text-[#4A4E55]">{waiting ? `${waiting} waiting for you.` : 'All reviewed.'}</p>
      <ul className="space-y-2">
        {clips.map((m) => (
          <li key={m.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-[16px] border p-4 ${m.status === 'discarded' ? 'border-[#E3E5E8] opacity-60' : 'border-[#E3E5E8]'}`}>
            <span className="min-w-0">
              <span className="block font-medium">{m.title}</span>
              <span className="text-[14px] text-[#6B6F76]">Take {takeNo(m.takeId)} · {clock(m.startSec)} to {clock(m.endSec)} · {Math.round(m.endSec - m.startSec)} sec</span>
            </span>
            <span className="flex items-center gap-2">
              {m.status === 'suggested' && <>
                <button type="button" onClick={() => skip(m)} className={`rounded-full border-[1.5px] border-[#C9CDD2] px-4 py-1.5 text-[14px] font-medium hover:border-black ${FOCUS}`}>Skip</button>
                <button type="button" onClick={() => keep(m)} className={`rounded-full bg-black px-4 py-1.5 text-[14px] font-medium text-white hover:bg-[#2a2a2a] ${FOCUS}`}>Keep</button>
              </>}
              {m.status === 'discarded' && <><span className="text-[14px] text-[#6B6F76]">Skipped</span><button type="button" onClick={() => undo(m)} className={`rounded-full px-3 py-1.5 text-[14px] font-medium underline ${FOCUS}`}>Undo</button></>}
              {(m.status === 'rendering' || m.status === 'queued') && <span className="text-[14px] text-[#4A4E55]">Kept, cutting it now</span>}
              {m.status === 'ready' && <span className="rounded-full bg-[#C7F000] px-3 py-1 text-[13px] font-medium">Kept and cut</span>}
              {m.status === 'error' && <span className="text-[14px] font-medium text-[#C42A14]">Couldn’t cut this one</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
