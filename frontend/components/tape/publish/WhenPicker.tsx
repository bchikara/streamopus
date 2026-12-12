'use client';

import { useMemo } from 'react';
import { INPUT, SEGMENT, SEGMENTED } from '../ui';
import type { Schedule, When } from '@/lib/social/socialApi';
import { browserZone, formatInZone, localInputToUtc, utcToLocalInput, zoneAbbr, zoneChoices } from '@/lib/social/zoned';
import { BestTimes } from './BestTimes';

/**
 * When a post goes out. Buffer's and Typefully's queue: "Next free time"
 * takes the workspace's next open posting time; Hootsuite's and Later's
 * scheduler: "Pick a time" with the time zone always named next to it, so a
 * 9:00 in Tokyo never silently becomes 9:00 here. Problems show inline under
 * the field, never in a popup.
 */

export interface WhenDraft { mode: 'now' | 'queue' | 'at'; local: string; tz: string }

export function startDraft(mode: WhenDraft['mode'] = 'now', atMs?: number, tz = browserZone()): WhenDraft {
  const base = atMs ?? Math.ceil((Date.now() + 3600_000) / 3600_000) * 3600_000;
  return { mode, local: utcToLocalInput(base, tz), tz };
}

/** The draft as the API takes it, or why it cannot be. */
export function toWhen(d: WhenDraft, schedule: Schedule | null, now = Date.now()): { ok: true; when: When } | { ok: false; error: string } {
  if (d.mode === 'now') return { ok: true, when: { mode: 'now' } };
  if (d.mode === 'queue') return schedule?.next ? { ok: true, when: { mode: 'queue' } } : { ok: false, error: 'There is no free posting time. Set posting times in Publish > Posts, or pick a time.' };
  const at = localInputToUtc(d.local, d.tz);
  if (Number.isNaN(at)) return { ok: false, error: 'Pick a date and time.' };
  if (at < now + 60_000) return { ok: false, error: 'Pick a time in the future.' };
  return { ok: true, when: { mode: 'at', at: new Date(at).toISOString() } };
}

const HINT = 'text-[13px] text-[#6B6F76]';

function QueueLine({ schedule }: { schedule: Schedule | null }) {
  if (!schedule) return <p className={HINT}>Checking your posting times...</p>;
  if (!schedule.next || !schedule.timeZone) {
    return <p className="text-[14px] text-[#4A4E55]">{schedule.slots.length ? 'Every posting time in the next few months is taken.' : 'No posting times yet.'} Set them in Publish &gt; Posts &gt; Posting times, or pick a time.</p>;
  }
  const at = new Date(schedule.next).getTime();
  return (
    <p className="text-[14px] text-[#2B2E33]" data-testid="queue-next">
      Next free time: <span className="font-medium">{formatInZone(at, schedule.timeZone)}</span> {zoneAbbr(at, schedule.timeZone)}
    </p>
  );
}

export function WhenPicker({ value, onChange, schedule, allowNow = true, label = 'When', platforms }: {
  value: WhenDraft; onChange: (v: WhenDraft) => void; schedule: Schedule | null; allowNow?: boolean; label?: string;
  /** Where the post goes: shows the best times for these platforms and "Suggest a time" (BestTimes.tsx). */
  platforms?: string[];
}) {
  const zones = useMemo(() => zoneChoices(browserZone(), value.tz, schedule?.timeZone ?? ''), [value.tz, schedule?.timeZone]);
  const at = localInputToUtc(value.local, value.tz);
  const here = browserZone();
  const modes: Array<{ v: WhenDraft['mode']; text: string }> = [
    ...(allowNow ? [{ v: 'now' as const, text: 'Now' }] : []),
    { v: 'queue', text: 'Next free time' },
    { v: 'at', text: 'Pick a time' },
  ];
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label={label} className={`inline-flex flex-wrap ${SEGMENTED}`}>
        {modes.map((m) => (
          <button key={m.v} type="button" role="radio" aria-checked={value.mode === m.v} onClick={() => onChange({ ...value, mode: m.v })} className={SEGMENT} data-testid={`when-${m.v}`}>{m.text}</button>
        ))}
      </div>
      {value.mode === 'queue' && <QueueLine schedule={schedule} />}
      {value.mode === 'at' && (
        <div className="flex flex-wrap items-center gap-2">
          <input type="datetime-local" aria-label="Publish time" value={value.local} onChange={(e) => onChange({ ...value, local: e.target.value })} className={`max-w-[230px] ${INPUT}`} data-testid="when-at-input" />
          <select aria-label="Time zone" value={value.tz} onChange={(e) => onChange({ ...value, tz: e.target.value })} className={`max-w-[240px] ${INPUT}`}>
            {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
          </select>
          {!Number.isNaN(at) && value.tz !== here && <p className={`w-full ${HINT}`}>That is {formatInZone(at, here)} where you are.</p>}
        </div>
      )}
      {platforms && platforms.length > 0 && <BestTimes platforms={platforms} onPick={(ms) => onChange({ ...value, mode: 'at', local: utcToLocalInput(ms, value.tz) })} />}
    </div>
  );
}
