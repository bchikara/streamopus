'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS, INPUT, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { countdownLeft, lowerThirdVisible, type ShowState } from '@/lib/stage/show';
import { GENERIC_PRESETS, type ShowPresets } from '@/lib/packs/presets';
import type { ShowAction } from './useStudioShow';
import { PersonBanners, SavedBanners, type Banner, type Person } from './BannerLists';

/**
 * The Show panel's cards: Moment, Lower third, Countdown, Goal, Ticker.
 * Tap targets are 44 px on desktop and 56 px on phones (producers run the
 * show from a phone through the producer link). See ShowPanel for references.
 */

type Run = (a: ShowAction) => Promise<boolean>;
const TAP = 'min-h-11 max-sm:min-h-14';
const FIRE = `${BTN_PRIMARY_SM} ${TAP} px-5 text-[15px]`;
const SECOND = `${BTN_SECONDARY} ${TAP}`;

function useTicker(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

export const clockText = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
};

export function Card({ title, keyHint, status, children }: { title: string; keyHint?: string; status?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3 rounded-[20px] border-[1.5px] border-black bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        {/* The hotkey lives in the tooltip, not in the heading, so a screen reader hears only the name. */}
        <h3 className="font-tape-display text-[17px] font-medium" title={keyHint ? `Hotkey: ${keyHint}` : undefined}>{title}</h3>
        {status}
      </div>
      {children}
    </section>
  );
}

/** "On air" chip: black, never red (red is for live/danger only, and the stream's own ON AIR lives in the top bar). */
const OnAir = ({ text = 'On air' }: { text?: string }) => <span className="rounded-full bg-black px-2.5 py-0.5 text-[12px] font-semibold text-[#C7F000]">{text}</span>;

/** Which pack the ready-made words come from, so a creator knows why they changed after a pack switch. */
const PackNote = ({ presets }: { presets: ShowPresets }) => (presets.pack ? <p className="text-[12px] text-[#4A4E55]">From {presets.pack.name}</p> : null);

export function MomentCard({ show, run, busy, presets: words = GENERIC_PRESETS }: { show: ShowState | null; run: Run; busy: boolean; presets?: ShowPresets }) {
  const [text, setText] = useState('');
  const fire = async (t: string) => { if (t.trim() && (await run({ type: 'moment', text: t.trim() }))) setText(''); };
  const presets = Array.from(new Set([show?.lastMoment, ...words.moments].filter((x): x is string => Boolean(x)))).slice(0, 6);
  return (
    <Card title="Moment" keyHint="F">
      <PackNote presets={words} />
      <div role="group" aria-label="Ready-made moments" className="flex flex-wrap gap-2">
        {presets.map((p) => <button key={p} type="button" disabled={busy} onClick={() => void fire(p)} className={`${SECOND} px-4`}>{p}</button>)}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void fire(text); }}>
        <input aria-label="Moment text" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} placeholder="Type a callout" className={`${INPUT} ${TAP}`} />
        <button type="submit" disabled={busy || !text.trim()} title="Fire (F fires the last one again)" className={FIRE}>Fire</button>
      </form>
    </Card>
  );
}

const LT_SECONDS: Array<[number, string]> = [[5, '5s'], [8, '8s'], [15, '15s'], [0, 'Stay']];

/** Who is on stage and the setup's saved banners, for one-press name banners (BannerLists). */
export interface BannerSources { sessionId: string; people: Person[]; saved: Banner[]; notify: (m: string) => void }

export function LowerThirdCard({ show, offset, run, busy, presets = GENERIC_PRESETS, banners }: { show: ShowState | null; offset: number; run: Run; busy: boolean; presets?: ShowPresets; banners?: BannerSources }) {
  const last = show?.lowerThird ?? null;
  const [title, setTitle] = useState(last?.title ?? '');
  const [subtitle, setSubtitle] = useState(last?.subtitle ?? '');
  const [seconds, setSeconds] = useState(last?.seconds ?? 8);
  const now = useTicker(Boolean(last?.on));
  const visible = show ? lowerThirdVisible(show, now + offset) : false;
  const left = visible && last?.until ? clockText(last.until - offset - now) : null;
  // One press fills the fields and puts it on air (StreamYard's banner list).
  const fire = (b: Banner) => { setTitle(b.title); setSubtitle(b.subtitle); void run({ type: 'lowerThird', title: b.title, subtitle: b.subtitle, seconds }); };
  return (
    <Card title="Lower third" keyHint="L" status={visible ? <OnAir text={left ? `On air · ${left}` : 'On air'} /> : undefined}>
      {banners && <PersonBanners people={banners.people} titles={show?.titles ?? {}} busy={busy} run={run} fire={fire} />}
      {presets.lowerThirds.length > 0 && (
        <div role="group" aria-label="Ready-made lower thirds" className="flex flex-wrap gap-2">
          {presets.lowerThirds.map((p) => (
            <button key={`${p.title}|${p.subtitle}`} type="button" disabled={busy} title={p.subtitle} onClick={() => fire(p)} className={`${SECOND} px-4`}>{p.title}</button>
          ))}
        </div>
      )}
      {banners && <SavedBanners sessionId={banners.sessionId} saved={banners.saved} draft={{ title, subtitle }} busy={busy} fire={fire} notify={banners.notify} />}
      <input aria-label="Name" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Name" className={`${INPUT} ${TAP}`} />
      <input aria-label="Second line" value={subtitle} maxLength={120} onChange={(e) => setSubtitle(e.target.value)} placeholder="Title, topic or handle" className={`${INPUT} ${TAP}`} />
      <div role="radiogroup" aria-label="How long it stays" className={SEGMENTED}>
        {LT_SECONDS.map(([v, label]) => <button key={v} type="button" role="radio" aria-checked={seconds === v} onClick={() => setSeconds(v)} className={`${SEGMENT} flex-1 ${TAP}`}>{label}</button>)}
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={busy || !title.trim()} onClick={() => void run({ type: 'lowerThird', title: title.trim(), subtitle: subtitle.trim(), seconds })} title="Show (L shows the last one again, Shift + L hides it)" className={`${FIRE} flex-1`}>Show</button>
        <button type="button" disabled={busy || !visible} onClick={() => void run({ type: 'lowerThirdHide' })} className={SECOND}>Hide now</button>
      </div>
    </Card>
  );
}

export function CountdownCard({ show, offset, run, busy }: { show: ShowState | null; offset: number; run: Run; busy: boolean }) {
  const cd = show?.countdown ?? { phase: 'idle' as const, durationMs: 300_000, endsAt: null, remainingMs: 300_000 };
  const now = useTicker(cd.phase === 'running');
  const [minutes, setMinutes] = useState(String(Math.round(cd.durationMs / 60_000) || 5));
  const left = countdownLeft(cd, now + offset);
  const mins = Number(minutes);
  const validMinutes = Number.isFinite(mins) && mins > 0 && mins <= 600;
  const start = () => void run(cd.phase === 'idle' ? { type: 'countdown', op: 'start', minutes: validMinutes ? mins : undefined } : { type: 'countdown', op: 'toggle' });
  return (
    <Card title="Countdown" keyHint="S" status={cd.phase === 'running' ? <OnAir /> : cd.phase === 'paused' ? <span className={CHIP}>Paused</span> : undefined}>
      <p aria-live="off" className="text-center font-tape-display text-[44px] leading-none tabular-nums">{clockText(cd.phase === 'idle' && validMinutes ? mins * 60_000 : left)}</p>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-[14px]">
          <input aria-label="Minutes" inputMode="decimal" value={minutes} disabled={cd.phase !== 'idle'} onChange={(e) => setMinutes(e.target.value.replace(/[^\d.]/g, '').slice(0, 5))} className={`${INPUT} ${TAP} w-20 text-center disabled:opacity-50`} />
          min
        </label>
        <button type="button" disabled={busy || (cd.phase === 'idle' && !validMinutes)} onClick={start} title="Start or pause (S)" className={`${FIRE} flex-1`}>{cd.phase === 'running' ? 'Pause' : cd.phase === 'paused' ? 'Resume' : 'Start'}</button>
        <button type="button" disabled={busy || cd.phase === 'idle'} onClick={() => void run({ type: 'countdown', op: 'reset', minutes: validMinutes ? mins : undefined })} className={SECOND}>Reset</button>
      </div>
    </Card>
  );
}

export function OnAirSwitch({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`flex items-center gap-2 rounded-full ${TAP} px-1 text-[13px] font-medium disabled:opacity-50 ${FOCUS}`}>
      <span className={`relative h-7 w-12 shrink-0 rounded-full border-2 border-black transition-colors ${on ? 'bg-[#C7F000]' : 'bg-[#E3E5E8]'}`}>
        <span className={`absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border-2 border-black bg-white transition-[left] ${on ? 'left-[21px]' : 'left-[1px]'}`} />
      </span>
      {on ? 'On air' : 'Off'}
    </button>
  );
}
