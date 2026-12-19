'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp, Pause, Play, Share2 } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, TAP } from '@/components/tape/ui';
import { modeOf, REPORT_EVERY_MS, targetPos, type PrompterView, type ShareMode } from '@/lib/studio/prompterSync';
import type { PrompterCommand } from './usePrompterSync';

/**
 * The pieces the shared prompter adds to the teleprompter window. Sharing
 * follows Google Docs / Figma: one Share button, a list of people, each with
 * a plain access choice (View only, Can control) and Off. The producer's bar
 * is a teleprompter operator's remote: play, speed, a position slider and
 * jump to a section.
 */

const ICON = `grid h-9 min-w-9 place-items-center rounded-full px-2 text-[#2B2E33] hover:bg-[#F6F7F8] hover:text-black disabled:opacity-35 ${TAP} ${FOCUS}`;
const PILL = `rounded-full px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
const ROW = 'flex items-center justify-between gap-2 py-1.5';

export function ShareButton({ open, onToggle, summary }: { open: boolean; onToggle: () => void; summary: string }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-label="Share script" title={summary || 'Share your script with guests'}
      className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold ${open ? 'bg-black text-white' : 'text-[#2B2E33] hover:bg-[#F6F7F8]'} ${FOCUS}`}>
      <Share2 className="h-3.5 w-3.5" aria-hidden="true" /> Share
    </button>
  );
}

const CHOICES: { mode: ShareMode | 'off'; label: string }[] = [
  { mode: 'off', label: 'Off' }, { mode: 'view', label: 'View only' }, { mode: 'control', label: 'Can control' },
];

function ShareRow({ name, current, onPick }: { name: string; current: ShareMode | null; onPick: (m: ShareMode | 'off') => void }) {
  return (
    <li className={ROW}>
      <span className="min-w-0 truncate text-[13px] font-medium">{name}</span>
      <span role="group" aria-label={`Script access for ${name}`} className="flex shrink-0 gap-0.5 rounded-full border-[1.5px] border-black bg-white p-0.5">
        {CHOICES.map((c) => (
          <button key={c.mode} type="button" aria-pressed={(current ?? 'off') === c.mode} onClick={() => onPick(c.mode)} className={PILL}>{c.label}</button>
        ))}
      </span>
    </li>
  );
}

export function SharePanel({ shares, guests, onShare }: {
  shares: PrompterView['shares']; guests: { userId: string; name: string }[]; onShare: (to: string, mode: ShareMode | 'off') => void;
}) {
  const all = shares?.guests && shares.guests !== 'none' ? shares.guests : null;
  return (
    <div className="border-b border-[#E3E5E8] bg-white px-4 py-2" data-testid="prompter-share">
      <p className="text-[12px] text-[#4A4E55]">View only follows your scrolling. Can control lets the guest scroll on their own. Never in the recording or the stream.</p>
      <ul className="mt-1 divide-y divide-[#E3E5E8]">
        <ShareRow name="All guests" current={all} onPick={(m) => onShare('guests', m)} />
        {guests.map((g) => <ShareRow key={g.userId} name={g.name} current={modeOf(shares, g.userId)} onPick={(m) => onShare(g.userId, m)} />)}
      </ul>
      {guests.length === 0 && <p className="py-1 text-[12px] text-[#6B6F76]">No guests are in the studio yet. All guests covers anyone who joins.</p>}
    </div>
  );
}

export function DrivenBanner({ name, onTakeBack }: { name: string; onTakeBack: () => void }) {
  return (
    <div role="status" className="flex items-center gap-2 border-b border-[#E3E5E8] bg-[#F6F7F8] px-4 py-1.5" data-testid="prompter-driven">
      <p className="min-w-0 flex-1 truncate text-[13px] font-medium">Producer is running your prompter{name ? ` (${name})` : ''}</p>
      <button type="button" onClick={onTakeBack} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>Take back control</button>
    </div>
  );
}

/** The live spot for the slider, a few times a second (the window itself moves every frame). */
function useLivePos(viewRef: RefObject<PrompterView | null>, serverNow: () => number): number {
  const [pos, setPos] = useState(0);
  useEffect(() => {
    const id = setInterval(() => { const v = viewRef.current; if (v) setPos(targetPos(v, serverNow())); }, 250);
    return () => clearInterval(id);
  }, [viewRef, serverNow]);
  return pos;
}

export interface ProducerBarProps {
  view: PrompterView | null;
  viewRef: RefObject<PrompterView | null>;
  serverNow: () => number;
  me: string;
  sections: { index: number; label: string }[];
  drive: (on: boolean) => void;
  command: (c: PrompterCommand) => void;
}

/** Dragging the slider sends at most ten seeks a second, and always the last one. */
function useSeek(command: (c: PrompterCommand) => void) {
  const last = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(pending.current), []);
  return (value: number) => {
    clearTimeout(pending.current);
    const wait = REPORT_EVERY_MS - (Date.now() - last.current);
    const send = () => { last.current = Date.now(); command({ action: 'seek', value }); };
    if (wait <= 0) send(); else pending.current = setTimeout(send, wait);
  };
}

function DriveControls({ view, viewRef, serverNow, sections, command }: ProducerBarProps & { view: PrompterView }) {
  const pos = useLivePos(viewRef, serverNow);
  const seek = useSeek(command);
  const speed = view.speed;
  return (
    <>
      <button type="button" onClick={() => command({ action: view.playing ? 'pause' : 'play' })} className={`flex h-9 items-center gap-1.5 rounded-full border-2 border-black bg-[#C7F000] px-4 text-[13px] font-semibold text-black ${TAP} ${FOCUS}`}>
        {view.playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} {view.playing ? 'Pause' : 'Play'}
      </button>
      <span className="flex items-center">
        <button type="button" onClick={() => command({ action: 'speed', value: Math.max(0.5, speed - 0.5) })} className={ICON} aria-label="Slower"><ChevronDown className="h-4 w-4" /></button>
        <span className="w-[64px] text-center text-[12px] font-semibold tabular-nums">Speed {speed % 1 ? speed.toFixed(1) : speed}</span>
        <button type="button" onClick={() => command({ action: 'speed', value: Math.min(10, speed + 0.5) })} className={ICON} aria-label="Faster"><ChevronUp className="h-4 w-4" /></button>
      </span>
      <input type="range" min={0} max={1000} value={Math.round(pos * 1000)} aria-label="Position in the script"
        onChange={(e) => seek(Number(e.currentTarget.value) / 1000)}
        className="h-1 w-[120px] cursor-pointer accent-black" />
      {sections.length > 0 && (
        <select aria-label="Jump to section" value="" onChange={(e) => { if (e.currentTarget.value) command({ action: 'section', value: Number(e.currentTarget.value) }); }}
          className={`h-9 max-w-[160px] rounded-full border-[1.5px] border-black bg-white px-3 text-[13px] ${TAP} ${FOCUS}`}>
          <option value="">Jump to…</option>
          {sections.map((s) => <option key={s.index} value={s.index}>{s.label}</option>)}
        </select>
      )}
    </>
  );
}

export function ProducerBar(p: ProducerBarProps) {
  const { view, me, drive } = p;
  const mine = Boolean(view?.driverId && view.driverId === me);
  const other = view?.driverId && !mine ? view.driverName || 'Another producer' : null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-1.5 border-t border-[#E3E5E8] bg-white px-2 py-1.5" data-testid="prompter-producer-bar">
      {mine && view ? (
        <>
          <DriveControls {...p} view={view} />
          <button type="button" onClick={() => drive(false)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>Hand back</button>
        </>
      ) : (
        <>
          <p className="px-2 text-[13px] text-[#4A4E55]">{other ? `${other} is running the host's prompter` : 'You see what the host reads'}</p>
          <button type="button" onClick={() => drive(true)} className={`${BTN_PRIMARY_SM} !py-1 !text-[13px]`}>{other ? 'Take over' : 'Run the host’s prompter'}</button>
        </>
      )}
    </div>
  );
}
