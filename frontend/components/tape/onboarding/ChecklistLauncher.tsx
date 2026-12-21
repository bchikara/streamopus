'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ListChecks, X } from 'lucide-react';
import { useOnboarding, saveOnboarding } from '@/lib/onboarding/useOnboarding';
import { checklistFor, nextItem, progressOf, showChecklist, type Item } from '@/lib/onboarding/checklist';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { useBarCache } from '@/lib/app/barCache';
import { useStudioActions } from '../home/actions';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '../ui';
import { CHECKLIST_OPEN_EVENT } from '@/lib/nav/appBarSignals';

/**
 * Getting started, opened by the person from the app bar ("1 of 4"): Linear's
 * and Notion's launcher that sits quietly until asked, never a tour or a
 * pop-up on page load (Chameleon: a list the person opens completes at 67%,
 * one that opens itself at 31%; 38% of pop-ups are closed within 4 seconds).
 * Four items that tick themselves from real events (lib/onboarding/checklist.ts),
 * the next one's button in lime. Hide removes the launcher; Settings > What
 * you make brings it back. Gone once all four are done.
 * Below md the button leaves the bar (owner, 2026-12-21: the phone bar was
 * crowded) and the account menu's "Getting started" row, with its progress
 * line, opens this panel (openChecklist in lib/nav/appBarSignals.ts): still
 * opened only by the person, as Linear's and Slack's phone apps keep setup
 * in the account sheet.
 */

function Action({ item, primary, onInvite, busy, close }: { item: Item; primary: boolean; onInvite: () => void; busy: boolean; close: () => void }) {
  const cls = primary ? BTN_PRIMARY_SM : BTN_SECONDARY;
  const a = item.action;
  if (a.kind === 'link') return <Link href={a.href} onClick={close} className={cls}>{item.cta}</Link>;
  return <button type="button" onClick={onInvite} disabled={busy} className={cls}>{item.cta}</button>;
}

const LAUNCHER = 'relative flex h-9 w-9 items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black text-[14px] font-medium hover:bg-[#F6F7F8] xl:h-auto xl:w-auto xl:px-2.5 xl:py-1.5';
const PROGRESS = 'absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-black px-1 text-center text-[11px] font-semibold leading-[18px] text-white tabular-nums xl:static xl:min-w-0 xl:bg-transparent xl:px-0 xl:text-[14px] xl:font-medium xl:leading-normal xl:text-[#4A4E55]';

/** The launcher drawn from the last known progress while onboarding loads: same size, not yet pressable. */
function LauncherFace({ done, total }: { done: number; total: number }) {
  return (
    <span aria-hidden className={LAUNCHER}>
      <ListChecks size={15} aria-hidden /> <span className="hidden xl:inline">Get started</span>
      <span className={PROGRESS}>{done}/{total}</span>
    </span>
  );
}

export function ChecklistLauncher() {
  const ob = useOnboarding();
  const [open, setOpen] = useState(false);
  const [hiding, setHiding] = useState(false);
  const actions = useStudioActions();
  const wrap = useRef<HTMLDivElement>(null);
  const panel = useFocusScope(open, () => setOpen(false), { trap: false });
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(CHECKLIST_OPEN_EVENT, show);
    return () => window.removeEventListener(CHECKLIST_OPEN_EVENT, show);
  }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open]);
  const visible = ob.data && !hiding && showChecklist(ob.data) ? progressOf(checklistFor(ob.data.answers, ob.data.facts)) : null;
  // Until onboarding loads, the last known progress holds the launcher's place (lib/app/barCache.ts).
  const known = useBarCache<{ done: number; total: number }>('checklist', ob.data ? visible && { done: visible.done, total: visible.total } : undefined);
  if (!ob.data) return known ? <LauncherFace done={known.done} total={known.total} /> : null;
  if (hiding || !showChecklist(ob.data)) return null;
  const items = checklistFor(ob.data.answers, ob.data.facts);
  const { done, total } = progressOf(items);
  const next = nextItem(items);
  const hide = async () => { setHiding(true); setOpen(false); if (!(await saveOnboarding({ dismissChecklist: true }))) setHiding(false); };

  return (
    <div ref={wrap} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" data-testid="checklist-launcher"
        aria-label={`Getting started, ${done} of ${total} done`}
        className={`${LAUNCHER} max-md:hidden ${FOCUS}`}>
        <ListChecks size={15} aria-hidden /> <span className="hidden xl:inline">Get started</span>
        {/* Below xl an icon with the progress as a badge, like the bell's count (the top bar holds five places at 768 px). */}
        <span aria-hidden data-testid="checklist-progress" className={PROGRESS}>{done}/{total}</span>
      </button>
      {open && (
        <div ref={panel} role="dialog" aria-label="Getting started" data-testid="checklist-panel"
          className="fixed inset-x-4 top-[72px] z-40 max-h-[calc(100dvh-88px)] overflow-y-auto rounded-[20px] border-2 border-black bg-white p-4 shadow-[0_4px_0_0_#000] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[380px]">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-[#4A4E55]">{done} of {total} done</p>
              <h2 className="font-tape-display text-[22px] font-medium leading-tight">Getting started</h2>
              <p className="mt-0.5 text-[14px] text-[#4A4E55]">Each step ticks itself off when you have done it.</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={17} aria-hidden /></button>
          </div>
          <ol className="mt-3 divide-y divide-[#E3E5E8]">
            {items.map((s, i) => (
              <li key={s.id} data-item={s.id} data-done={s.done || undefined} className="flex items-start gap-3 py-3">
                <span className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-black text-[13px] font-semibold ${s.done ? 'bg-[#C7F000]' : 'bg-white'}`} aria-hidden="true">
                  {s.done ? <Check size={14} strokeWidth={3} /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-[15px] font-semibold ${s.done ? 'text-[#4A4E55] line-through decoration-2' : ''}`}>{s.title}<span className="sr-only">{s.done ? ' (done)' : ''}</span></p>
                  {!s.done && <p className="mt-0.5 text-[13px] leading-snug text-[#4A4E55]">{s.body}</p>}
                  {!s.done && <div className="mt-2"><Action item={s} primary={s.id === next} onInvite={() => void actions.invite()} busy={actions.busy === 'invite'} close={() => setOpen(false)} /></div>}
                </div>
              </li>
            ))}
          </ol>
          <button type="button" onClick={() => void hide()} className="mt-1 text-[13px] text-[#4A4E55] underline hover:text-black">Hide this list</button>
        </div>
      )}
    </div>
  );
}
