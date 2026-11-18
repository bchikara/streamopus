'use client';

import { useEffect, useState } from 'react';
import { Flag } from 'lucide-react';
import { api } from '@/lib/api';
import { FOCUS } from '../ui';

/**
 * The moments the host or a producer marked while recording this take (K or
 * the Mark button in the studio), as a row of times under the player: click
 * one to jump there (Riverside lists its markers the same way beside the
 * recording). Nothing is shown for a take without marks.
 */

interface Mark { id: string; at: number; label?: string }

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function TakeMarks({ takeId, onSeek }: { takeId: string; onSeek: (sec: number) => void }) {
  const [marks, setMarks] = useState<Mark[]>([]);
  useEffect(() => {
    let alive = true;
    setMarks([]);
    void api.get(`/api/recordings/${takeId}/markers`).then((r) => {
      const b = r as { success?: boolean; markers?: Mark[] };
      if (alive && b.success && Array.isArray(b.markers)) setMarks(b.markers);
    });
    return () => { alive = false; };
  }, [takeId]);

  if (marks.length === 0) return null;
  return (
    <section aria-label="Marked moments" className="mt-4">
      <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-black"><Flag size={14} aria-hidden /> Marked while recording</h3>
      <ul className="mt-2 flex flex-wrap gap-2">
        {marks.map((m) => (
          <li key={m.id}>
            {/* Two seconds early, so the moment itself is not cut off. */}
            <button type="button" onClick={() => onSeek(Math.max(0, m.at - 2))} title={`Play from ${clock(m.at)}`}
              className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium tabular-nums text-black hover:bg-[#F6F7F8] ${FOCUS}`}>
              {clock(m.at)}{m.label ? ` · ${m.label}` : ''}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
