'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { BTN_SECONDARY, FOCUS, INPUT } from '../ui';

/**
 * When registrants are reminded (Livestorm's reminder plan): a week, a day
 * and an hour before are on by default; the host removes any and adds their
 * own (10 minutes to 30 days before, up to five).
 */

const UNITS = [{ id: 'm', label: 'minutes', mins: 1 }, { id: 'h', label: 'hours', mins: 60 }, { id: 'd', label: 'days', mins: 1440 }] as const;
const MAX = 5;

export function offsetLabel(m: number): string {
  if (m % 10080 === 0) return m === 10080 ? '1 week before' : `${m / 10080} weeks before`;
  if (m % 1440 === 0) return m === 1440 ? '1 day before' : `${m / 1440} days before`;
  if (m % 60 === 0) return m === 60 ? '1 hour before' : `${m / 60} hours before`;
  return `${m} minutes before`;
}

export function RemindersEditor({ offsets, onChange }: { offsets: number[]; onChange: (o: number[]) => void }) {
  const [amount, setAmount] = useState('30');
  const [unit, setUnit] = useState<(typeof UNITS)[number]['id']>('m');
  const add = () => {
    const mins = Math.round(Number(amount) * (UNITS.find((u) => u.id === unit)?.mins ?? 1));
    if (!(mins >= 10 && mins <= 43200) || offsets.includes(mins)) return;
    onChange([...offsets, mins].sort((a, b) => b - a));
  };
  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-2" aria-label="Reminders">
        {offsets.length === 0 && <li className="text-[14px] text-[#4A4E55]">No reminders.</li>}
        {offsets.map((m) => (
          <li key={m} className="flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white py-1 pl-3 pr-1 text-[14px]">
            {offsetLabel(m)}
            <button type="button" aria-label={`Remove the reminder ${offsetLabel(m)}`} onClick={() => onChange(offsets.filter((x) => x !== m))} className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={13} /></button>
          </li>
        ))}
      </ul>
      {offsets.length < MAX && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="w-24"><span className="sr-only">How long before</span><input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} className={INPUT} /></label>
          <label><span className="sr-only">Unit</span>
            <select value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)} className={INPUT}>{UNITS.map((u) => <option key={u.id} value={u.id}>{u.label} before</option>)}</select>
          </label>
          <button type="button" onClick={add} className={BTN_SECONDARY}><Plus size={15} /> Add reminder</button>
        </div>
      )}
    </div>
  );
}
