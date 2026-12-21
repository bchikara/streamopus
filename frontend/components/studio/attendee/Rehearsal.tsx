'use client';

import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { useEffect, useRef, useState } from 'react';
import { Radio, Theater } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, MENU } from '@/components/tape/ui';
import { Portal } from '@/components/tape/Portal';
import { clock } from '@/lib/studio/statusLine';
import { rehearsalLine, type Rehearsal, type StudioRole } from '@/lib/studio/attendeeControls';

/**
 * Rehearsal (tracker web-practice-session). Reference: Zoom Webinar's practice
 * session (a banner "Practice session: only panelists can see", then "Start
 * webinar" in the same window) and StreamYard's backstage run-through. One
 * calm line for everyone in the room; the crew also get Go live (the real
 * stream starts without leaving the room) and End rehearsal.
 */

function useClock(since: number | null): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [since]);
  return since ? clock(now - since) : '';
}

export function RehearsalBar({ rehearsal, role, onGoLive, onEnd }: { rehearsal: Rehearsal | null; role: StudioRole; onGoLive?: () => void; onEnd?: () => void }) {
  const line = rehearsalLine(rehearsal, role);
  const elapsed = useClock(line && rehearsal?.since ? rehearsal.since : null);
  if (!line) return null;
  const crew = role !== 'guest';
  return (
    <div role="status" data-testid="rehearsal-bar" className="relative z-20 mx-5 mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[16px] border-[1.5px] border-black bg-[#F6F7F8] px-4 py-2.5 max-sm:mx-3 sm:mx-6">
      <Theater size={17} aria-hidden="true" className="shrink-0" />
      <p className="min-w-0 flex-1 text-[14px]">
        <span className="font-semibold">{line.title}</span>
        <span className="text-[#4A4E55]"> · {line.detail}</span>
        {elapsed && <span className="ml-1 tabular-nums text-[#4A4E55]"> {elapsed}</span>}
      </p>
      {crew && onEnd && <button type="button" onClick={onEnd} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px] max-sm:min-h-11`}>End rehearsal</button>}
      {crew && onGoLive && <button type="button" onClick={onGoLive} data-testid="rehearsal-go-live" className={`${BTN_PRIMARY_SM} max-sm:min-h-11`}><Radio size={15} /> Go live</button>}
    </div>
  );
}

/** "Rehearse" beside Go live in the top bar, with the one choice that matters: keep a take or not. */
export function RehearseButton({ onStart, recording }: { onStart: (record: boolean) => void; recording: boolean }) {
  const [open, setOpen] = useState(false);
  const [record, setRecord] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const panel = useFocusScope<HTMLDivElement>(open, () => setOpen(false), { trap: false });
  const toggle = () => {
    // Under the button, right edges lined up, kept 12 px inside the screen (288 px wide).
    const r = ref.current?.getBoundingClientRect();
    if (r) setAt({ top: r.bottom + 8, left: Math.max(12, Math.min(r.right - 288, window.innerWidth - 300)) });
    setOpen((v) => !v);
  };
  useEffect(() => {
    if (!open) return;
    // Escape, focus in and focus back to the button: useFocusScope (docs/ACCESSIBILITY.md).
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open, panel]);

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={toggle} disabled={recording} aria-haspopup="dialog" aria-expanded={open}
        title={recording ? 'Stop the recording first. A rehearsal starts with nothing running.' : 'Run through the show privately before going live'}
        className={`${BTN_SECONDARY} max-sm:min-h-11`}>
        <Theater size={15} /><span className="max-sm:hidden">Rehearse</span>
      </button>
      {/* Portal: at 390 px the button sits near the left of the studio top bar, whose overflow:hidden cut the panel and
          right-0 put it 99 px off the screen. */}
      {open && (
        <Portal>
        <div ref={panel} role="dialog" aria-label="Start a rehearsal" style={at} className={`fixed z-[70] w-72 p-4 ${MENU}`}>
          <p className="font-tape-display text-[16px] font-medium">Rehearse the show</p>
          <p className="mt-1 text-[13px] text-[#4A4E55]">Everyone on stage runs through it. Scenes, graphics, media and the Show panel work as live. Nothing is streamed.</p>
          <label className="mt-3 flex cursor-pointer items-start gap-2 text-[14px]">
            <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} className={`${CHECKBOX} mt-0.5`} />
            <span>Record this rehearsal<span className="block text-[12px] text-[#4A4E55]">Saved as a take named Rehearsal</span></span>
          </label>
          <button type="button" data-testid="rehearsal-start" onClick={() => { setOpen(false); onStart(record); }} className={`${BTN_PRIMARY_SM} mt-3 w-full`}>Start rehearsal</button>
        </div>
        </Portal>
      )}
    </div>
  );
}
