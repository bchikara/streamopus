'use client';

import { useState } from 'react';
import { Scissors } from 'lucide-react';
import {
  PLATFORMS, lengthTip, lengthWarning, type PlatformSpec, type SafeZone, type Target,
} from '@/lib/clips/platformFormats';
import { BTN_SECONDARY, FOCUS, SEGMENT, SEGMENTED } from '../ui';

/**
 * Where a clip will be posted, chosen per clip, and what that asks of it.
 *
 * Reference: Opus Clip and Riverside Magic Clips pick the platform (and so the
 * shape) per clip and export one file per shape; CapCut and Descript warn when
 * a clip runs over a platform's limit and leave the cut to the person. So: the
 * platforms are toggles in place (no dialog), each shape is made on Keep, and
 * over a limit there is one calm line with Trim to fit. Nothing is cut silently.
 */

const CHIP = `inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white disabled:opacity-50 ${FOCUS}`;

interface PickerProps { targets: Target[]; locked: boolean; onTargets: (next: Target[]) => void }

/** One toggle per platform; a platform that takes two shapes shows the choice once it is on. */
export function PlatformPicker({ targets, locked, onTargets }: PickerProps) {
  const chosen = (p: PlatformSpec) => targets.find((t) => t.platform === p.id);
  const toggle = (p: PlatformSpec) => {
    if (chosen(p)) { if (targets.length > 1) onTargets(targets.filter((t) => t.platform !== p.id)); return; }
    onTargets([...targets, { platform: p.id, aspect: p.aspects[0] }]);
  };
  const reshape = (p: PlatformSpec, aspect: Target['aspect']) => onTargets(targets.map((t) => (t.platform === p.id ? { ...t, aspect } : t)));
  const twoShapes = PLATFORMS.filter((p) => p.aspects.length > 1 && chosen(p));
  return (
    <div className="space-y-2" data-testid="clip-platforms">
      <div role="group" aria-label="Post to" className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[13px] text-[#4A4E55]">Post to</span>
        {PLATFORMS.map((p) => {
          const on = chosen(p);
          return (
            <button
              key={p.id} type="button" data-platform={p.id} aria-pressed={Boolean(on)} disabled={locked || (Boolean(on) && targets.length === 1)}
              title={on && targets.length === 1 ? 'A clip needs at least one place to go' : undefined} onClick={() => toggle(p)} className={CHIP}
            >
              {p.label}<span aria-hidden className="text-[11px] opacity-70">{(on?.aspect ?? p.aspects[0])}</span>
            </button>
          );
        })}
      </div>
      {twoShapes.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-[#4A4E55]">{p.label} as</span>
          <div role="group" aria-label={`Shape for ${p.label}`} className={SEGMENTED}>
            {p.aspects.map((a) => (
              <button key={a} type="button" disabled={locked} aria-pressed={chosen(p)?.aspect === a} onClick={() => reshape(p, a)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{a}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

interface LengthProps { lengthSec: number; targets: Target[]; locked: boolean; onTrim: () => Promise<'all' | 'start' | 'best' | null | undefined> }

/** Over a chosen platform's limit: one line and Trim to fit. A tip when a platform favours another length. */
export function LengthNote({ lengthSec, targets, locked, onTrim }: LengthProps) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const warning = lengthWarning(lengthSec, targets);
  const tip = warning ? null : lengthTip(lengthSec, targets);
  const trim = async () => {
    setBusy(true);
    const kept = await onTrim();
    setBusy(false);
    setDone(kept === 'best' ? 'Kept the strongest part.' : kept === 'start' ? 'Kept the start.' : '');
  };
  if (!warning && !tip && !done) return null;
  return (
    <div className="space-y-1" data-testid="clip-length-note">
      {warning && (
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-[#4A4E55]" role="status">
          <span>{warning}</span>
          <button type="button" disabled={locked || busy} onClick={() => { void trim(); }} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>
            <Scissors size={13} aria-hidden /> {busy ? 'Trimming…' : 'Trim to fit'}
          </button>
        </p>
      )}
      {!warning && done && <p className="text-[13px] text-[#4A4E55]" role="status">{done} Reset goes back to the suggestion.</p>}
      {tip && <p className="text-[12px] text-[#6B6F76]">{tip}</p>}
    </div>
  );
}

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

/** Shades where the platform's buttons and caption sit; the clear frame is what every viewer sees. */
export function SafeZoneOverlay({ zone }: { zone: SafeZone }) {
  const shade = 'pointer-events-none absolute bg-black/35';
  return (
    <div aria-hidden data-testid="safe-zone" className="pointer-events-none absolute inset-0">
      <div className={`${shade} inset-x-0 top-0`} style={{ height: pct(zone.top) }} />
      <div className={`${shade} inset-x-0 bottom-0`} style={{ height: pct(zone.bottom) }} />
      <div className={`${shade} left-0`} style={{ top: pct(zone.top), bottom: pct(zone.bottom), width: pct(zone.left) }} />
      <div className={`${shade} right-0`} style={{ top: pct(zone.top), bottom: pct(zone.bottom), width: pct(zone.right) }} />
      <div
        className="absolute rounded-[4px] border border-dashed border-white/80"
        style={{ top: pct(zone.top), bottom: pct(zone.bottom), left: pct(zone.left), right: pct(zone.right) }}
      />
    </div>
  );
}
