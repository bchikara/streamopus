'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { PLATFORM_NAME, type Platform } from '../setups/api';
import { FOCUS, SEGMENT } from '../ui';

/**
 * "Streams to" on a booking (tracker ux-bulk-quick-wins): optional, one of
 * the host's own setups, which the studio then opens with and Go live picks
 * first (backend services/bookingSetup.ts). Restream's and StreamYard's
 * scheduled broadcasts name their destinations when booked, so a missing one
 * shows up at booking, not at go-live. Reuses Setups: nothing new to set up
 * here, and the stream keys stay in Setups. "None" keeps the old behaviour
 * (pick at Go live).
 *
 * On a repeating booking it is kept on the series and every date gets it
 * (ux-booking-series-setup), the way a recurring Google Calendar event keeps
 * its conference link and Restream's recurring events keep their channels;
 * `reach` says which dates the pick covers.
 */

interface Brief { id: string; name: string; isDefault: boolean; mine?: boolean; destinations: Array<{ platform: string }> }

const where = (s: Brief) => {
  const names = Array.from(new Set(s.destinations.map((d) => PLATFORM_NAME[d.platform as Platform] ?? d.platform)));
  return names.length ? names.join(', ') : 'no destinations yet';
};

export function BookingSetup({ value, onChange, reach }: { value: string; onChange: (id: string) => void; reach?: 'series' | 'date' }) {
  const [setups, setSetups] = useState<Brief[] | null>(null);
  useEffect(() => {
    let live = true;
    void api.get('/api/setups?brief=1').then((r) => {
      if (!live) return;
      const list = (r as { setups?: Brief[] }).setups;
      // Only the host's own: a teammate's setup goes live from its owner's studio.
      setSetups(Array.isArray(list) ? list.filter((s) => s.mine !== false) : []);
    });
    return () => { live = false; };
  }, []);
  if (setups === null) return null;
  const known = !value || setups.some((s) => s.id === value);
  return (
    <div data-testid="booking-setup">
      <p id="b-setup-label" className="mb-1.5 text-[14px] font-medium">Streams to <span className="font-normal text-[#6B6F76]">(optional)</span></p>
      {setups.length === 0 ? (
        <p className="text-[14px] text-[#4A4E55]">Save where you stream once in <Link href="/dashboard/setups" className={`font-medium text-black underline underline-offset-2 ${FOCUS}`}>Setups</Link>, then pick it here.</p>
      ) : (
        <div role="radiogroup" aria-labelledby="b-setup-label" className="flex flex-wrap gap-2">
          <button type="button" role="radio" aria-checked={!value} onClick={() => onChange('')} className={`rounded-full border-[1.5px] border-black ${SEGMENT}`}>Pick at Go live</button>
          {setups.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={value === s.id} onClick={() => onChange(s.id)} className={`max-w-full truncate rounded-full border-[1.5px] border-black text-left ${SEGMENT}`}>
              {s.name} <span className="opacity-70">· {where(s)}</span>
            </button>
          ))}
          {!known && <span className="text-[13px] text-[#4A4E55]">The setup booked before is no longer yours to use.</span>}
        </div>
      )}
      <p className="mt-1.5 text-[14px] text-[#4A4E55]">
        {reach === 'series' ? 'Every date streams here. ' : reach === 'date' ? 'Only this date. ' : ''}The studio opens with it and Go live picks it first. Stream keys stay in Setups.
      </p>
    </div>
  );
}
