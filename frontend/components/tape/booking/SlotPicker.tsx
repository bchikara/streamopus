'use client';

import { useMemo, useState } from 'react';
import { Globe } from 'lucide-react';
import { FOCUS, INPUT, SELECTED } from '../ui';
import { groupByDay, timeLabel, zoneChoices } from '@/lib/booking/slots';

/**
 * Pick a time (Calendly and SavvyCal's picker): the visitor's own time zone
 * is detected and shown above the list, changeable in one place; days with
 * open times go down the side (the chosen one a black pill), that day's times
 * beside it as buttons. Only open times are drawn, so there is nothing to
 * click that would then fail; a time someone else just took comes back from
 * the server as a calm line and a fresh list.
 */

interface Props {
  starts: number[];
  tz: string;
  onTz: (tz: string) => void;
  picked: number | null;
  onPick: (start: number) => void;
  hostZone?: string;
}

export function SlotPicker({ starts, tz, onTz, picked, onPick, hostZone }: Props) {
  const days = useMemo(() => groupByDay(starts, tz), [starts, tz]);
  const [dayKey, setDayKey] = useState<string | null>(null);
  const zones = useMemo(() => zoneChoices([tz, hostZone ?? '']), [tz, hostZone]);
  const day = days.find((d) => d.key === dayKey) ?? days[0];
  return (
    <div className="space-y-4" data-testid="slot-picker">
      <label className="flex items-center gap-2 text-[14px] text-[#4A4E55]">
        <Globe size={15} aria-hidden />
        <span>Times in</span>
        <select value={tz} onChange={(e) => onTz(e.target.value)} className={`${INPUT} w-auto max-w-[240px] py-1.5`} aria-label="Your time zone">
          {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
        </select>
      </label>
      {!days.length ? (
        <p role="status" className="rounded-[16px] bg-[#F6F7F8] px-4 py-6 text-center text-[15px] text-[#4A4E55]">No open times right now. Check back soon, or write to the host.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-[200px_1fr]">
          <ul aria-label="Days" className="flex gap-1 overflow-x-auto pb-1 sm:block sm:max-h-[360px] sm:space-y-1 sm:overflow-y-auto">
            {days.map((d) => (
              <li key={d.key} className="shrink-0">
                <button type="button" onClick={() => setDayKey(d.key)} aria-pressed={d.key === day?.key}
                  className={`w-full whitespace-nowrap rounded-[12px] px-3 py-2 text-left text-[15px] ${d.key === day?.key ? SELECTED : 'hover:bg-[#F6F7F8]'} ${FOCUS}`}>
                  {d.label}
                </button>
              </li>
            ))}
          </ul>
          <div role="group" aria-label={day ? `Times on ${day.label}` : 'Times'} className="grid grid-cols-2 content-start gap-2 sm:grid-cols-3">
            {day?.starts.map((s) => (
              <button key={s} type="button" onClick={() => onPick(s)} aria-pressed={picked === s} data-slot={s}
                className={`rounded-full border-[1.5px] border-black px-3 py-2 text-[15px] font-medium ${picked === s ? 'bg-[#C7F000] shadow-[0_3px_0_0_#000]' : 'bg-white hover:bg-[#F6F7F8]'} ${FOCUS}`}>
                {timeLabel(s, tz)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
