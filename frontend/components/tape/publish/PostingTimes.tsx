'use client';

import { useMemo, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, ICON_BTN_SM, INPUT, SEGMENT } from '../ui';
import { saveSchedule, type Schedule, type Slot } from '@/lib/social/socialApi';
import { browserZone, DAY_SHORT, zoneChoices } from '@/lib/social/zoned';

/**
 * The queue's posting times, Buffer's posting schedule: one row per time of
 * day with the weekdays it runs on ("9:00 AM, Tue Thu"), in one named time
 * zone for the workspace. "Add to queue" in the composer takes the next of
 * these no post holds yet. Saving shows the next free time right away.
 */

interface Row { key: number; time: string; days: number[] }

const toTime = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMinute = (t: string): number => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };

function rowsOf(slots: Slot[]): Row[] {
  const by = new Map<number, number[]>();
  for (const s of slots) by.set(s.minute, [...(by.get(s.minute) ?? []), s.day]);
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([m, days], i) => ({ key: i, time: toTime(m), days: days.sort() }));
}

function slotsOf(rows: Row[]): Slot[] {
  return rows.flatMap((r) => (/^\d{2}:\d{2}$/.test(r.time) ? r.days.map((day) => ({ day, minute: toMinute(r.time) })) : []));
}

function TimeRow({ row, onChange, onRemove, disabled }: { row: Row; onChange: (r: Row) => void; onRemove: () => void; disabled: boolean }) {
  const toggle = (d: number) => onChange({ ...row, days: row.days.includes(d) ? row.days.filter((x) => x !== d) : [...row.days, d].sort() });
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <input type="time" aria-label="Time" value={row.time} disabled={disabled} onChange={(e) => onChange({ ...row, time: e.target.value })} className={`w-[130px] ${INPUT}`} />
      <div role="group" aria-label={`Days for ${row.time}`} className="flex flex-wrap gap-1">
        {DAY_SHORT.map((d, i) => (
          <button key={d} type="button" aria-pressed={row.days.includes(i)} disabled={disabled} onClick={() => toggle(i)} className={`${SEGMENT} border-[1.5px] border-[#C9CDD2] px-2.5`}>{d}</button>
        ))}
      </div>
      {!disabled && <button type="button" aria-label={`Remove ${row.time}`} onClick={onRemove} className={ICON_BTN_SM}><X size={16} aria-hidden /></button>}
    </li>
  );
}

export function PostingTimes({ schedule, open, onClose, onSaved }: { schedule: Schedule | null; open: boolean; onClose: () => void; onSaved: (s: Schedule) => void }) {
  const [tz, setTz] = useState(schedule?.timeZone ?? browserZone());
  const [rows, setRows] = useState<Row[]>(() => (schedule?.slots.length ? rowsOf(schedule.slots) : [{ key: 0, time: '09:00', days: [2, 4] }]));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const zones = useMemo(() => zoneChoices(tz, browserZone()), [tz]);
  const canEdit = schedule?.canEdit ?? false;

  const save = async () => {
    setBusy(true); setProblem('');
    const r = await saveSchedule(tz, slotsOf(rows));
    setBusy(false);
    if (r.ok) { onSaved(r.value); onClose(); } else setProblem(r.message);
  };

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-3">
      {problem && <p role="alert" className="mr-auto text-[14px] text-[#C42A14]">{problem}</p>}
      <button type="button" onClick={onClose} className={BTN_SECONDARY}>{canEdit ? 'Cancel' : 'Close'}</button>
      {canEdit && <button type="button" disabled={busy} onClick={() => { void save(); }} className={BTN_PRIMARY} data-testid="posting-times-save">{busy && <Loader2 size={16} className="animate-spin" aria-hidden />}Save</button>}
    </div>
  );

  return (
    <Modal open={open} onClose={onClose} title="Posting times" description="Add to queue sends each post at the next of these times that no other post holds." maxWidth="max-w-2xl" footer={footer}>
      <div className="space-y-4">
        {!canEdit && <p className="rounded-[14px] bg-[#F6F7F8] p-3 text-[14px]">Viewers can see the posting times but not change them.</p>}
        <label className="block">
          <span className="block text-[14px] font-medium">Time zone</span>
          <select value={tz} disabled={!canEdit} onChange={(e) => setTz(e.target.value)} className={`mt-1.5 max-w-[320px] ${INPUT}`}>
            {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
          </select>
        </label>
        <ul className="divide-y divide-[#E3E5E8]" aria-label="Times">
          {rows.map((r) => (
            <TimeRow key={r.key} row={r} disabled={!canEdit} onChange={(n) => setRows((all) => all.map((x) => (x.key === r.key ? n : x)))} onRemove={() => setRows((all) => all.filter((x) => x.key !== r.key))} />
          ))}
        </ul>
        {!rows.length && <p className="text-[14px] text-[#4A4E55]">No times. Add to queue stays off until there is one.</p>}
        {canEdit && <button type="button" onClick={() => setRows((all) => [...all, { key: Date.now(), time: '12:00', days: [1, 2, 3, 4, 5] }])} className={BTN_SECONDARY}><Plus size={14} aria-hidden /> Add a time</button>}
      </div>
    </Modal>
  );
}
