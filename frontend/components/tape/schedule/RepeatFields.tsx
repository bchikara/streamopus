'use client';

import { FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { MAX_COUNT, repeatOptions, type RepeatChoice } from '@/lib/series/repeat';

/**
 * Repeat on the booking form, Google Calendar's way: one select worded for
 * the day picked ("Weekly on Tuesday"), then, only when it repeats, when it
 * ends (after a number of times, or on a day). Zoom and Google both lead
 * with these few choices; anything rarer is a new series.
 */

export interface RepeatState {
  repeat: RepeatChoice;
  endKind: 'count' | 'until';
  count: number;
  until: string;
}

const FIELD = `rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2.5 text-[16px] ${FOCUS}`;

export function RepeatFields({ day, value, onChange, allowNone = true }: { day: string; value: RepeatState; onChange: (next: RepeatState) => void; allowNone?: boolean }) {
  const options = repeatOptions(day).filter((o) => allowNone || o.value !== 'none');
  const set = (patch: Partial<RepeatState>) => onChange({ ...value, ...patch });
  return (
    <div>
      <label htmlFor="b-repeat" className="mb-1.5 block text-[14px] font-medium">Repeat</label>
      <select id="b-repeat" value={value.repeat} onChange={(e) => set({ repeat: e.target.value as RepeatChoice })} className={`w-full ${FIELD}`}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {value.repeat !== 'none' && (
        <div className="mt-3 rounded-[16px] bg-[#F6F7F8] p-3">
          <div role="radiogroup" aria-label="Ends" className="flex flex-wrap items-center gap-3">
            <span className="text-[14px] font-medium">Ends</span>
            <div className={SEGMENTED}>
              <button type="button" role="radio" aria-checked={value.endKind === 'count'} onClick={() => set({ endKind: 'count' })} className={SEGMENT}>After</button>
              <button type="button" role="radio" aria-checked={value.endKind === 'until'} onClick={() => set({ endKind: 'until' })} className={SEGMENT}>On a day</button>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[14px]">
            {value.endKind === 'count' ? (
              <>
                <input id="b-count" aria-label="How many times" type="number" min={2} max={MAX_COUNT} value={value.count} onChange={(e) => set({ count: Number(e.target.value) })} className={`w-24 ${FIELD}`} />
                <span>times</span>
              </>
            ) : (
              <input id="b-until" aria-label="Last day" type="date" min={day} value={value.until} onChange={(e) => set({ until: e.target.value })} className={FIELD} />
            )}
          </div>
          <p className="mt-2 text-[13px] text-[#4A4E55]">Each date gets its own join link and reminders. Guests get one calendar event for the series.</p>
        </div>
      )}
    </div>
  );
}

/** "This date" or "This and following", asked before saving a change to one date of a series. */
export function ScopeChoice({ value, onChange, label }: { value: 'one' | 'following'; onChange: (v: 'one' | 'following') => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-3">
      <span className="text-[14px] font-medium">{label}</span>
      <div className={SEGMENTED}>
        <button type="button" role="radio" aria-checked={value === 'one'} onClick={() => onChange('one')} className={SEGMENT}>This date</button>
        <button type="button" role="radio" aria-checked={value === 'following'} onClick={() => onChange('following')} className={SEGMENT}>This and following</button>
      </div>
    </div>
  );
}
