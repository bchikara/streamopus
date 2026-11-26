'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, X } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '../ui';
import { checklistFor, nextItem, type Item, type OnboardingState } from '@/lib/onboarding/checklist';
import { saveOnboarding } from '@/lib/onboarding/useOnboarding';

/**
 * Getting started on home: a short list that ticks itself from what Cue has
 * on record (Loom's and Linear's getting-started lists: real events, never a
 * checkbox you tick yourself), the next item's button in lime, the rest
 * quiet. Dismissible; Settings > What you make brings it back. Gone once
 * every item is done.
 */

export interface StartHandlers { record: () => void; invite: () => void; goLive: () => void; busy: 'record' | 'invite' | 'meeting' | null }

function Action({ item, primary, on }: { item: Item; primary: boolean; on: StartHandlers }) {
  const cls = primary ? BTN_PRIMARY_SM : BTN_SECONDARY;
  const a = item.action;
  if (a.kind === 'link') return <Link href={a.href} className={cls}>{item.cta}</Link>;
  const run = a.kind === 'record' ? on.record : a.kind === 'invite' ? on.invite : on.goLive;
  const busy = (a.kind === 'record' && on.busy === 'record') || (a.kind === 'invite' && on.busy === 'invite');
  return <button type="button" onClick={run} disabled={busy} className={cls}>{item.cta}</button>;
}

export function GettingStarted({ state, name, on }: { state: OnboardingState; name?: string; on: StartHandlers }) {
  const [hiding, setHiding] = useState(false);
  const items = checklistFor(state.answers, state.facts);
  const next = nextItem(items);
  const doneCount = items.filter((i) => i.done).length;
  const first = name?.split(' ')[0];
  const dismiss = async () => {
    setHiding(true);
    if (!(await saveOnboarding({ dismissChecklist: true }))) setHiding(false);
  };
  if (hiding) return null;

  return (
    <section aria-labelledby="start-title" className="self-start rounded-[24px] bg-[#F6F7F8] p-6 sm:p-8">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-medium text-[#4A4E55]">{doneCount} of {items.length} done</p>
          <h2 id="start-title" className="mt-1 font-tape-display text-[30px] font-medium leading-tight">{doneCount === 0 && first ? `Welcome, ${first}` : 'Getting started'}</h2>
          <p className="mt-1 text-[16px] text-[#4A4E55]">Each step ticks itself off when you have done it.</p>
        </div>
        <button type="button" onClick={() => void dismiss()} aria-label="Hide getting started" title="Hide. Bring it back in Settings." className={`grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-white ${FOCUS}`}><X size={18} aria-hidden /></button>
      </div>
      <ol className="mt-6 divide-y divide-[#E3E5E8] rounded-[20px] border-[1.5px] border-black bg-white">
        {items.map((s, i) => (
          <li key={s.id} data-item={s.id} data-done={s.done || undefined} className="flex flex-wrap items-center gap-4 px-5 py-4">
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-black text-[15px] font-semibold ${s.done ? 'bg-[#C7F000]' : 'bg-white'}`} aria-hidden="true">
              {s.done ? <Check size={17} strokeWidth={3} /> : i + 1}
            </span>
            <div className="min-w-[200px] flex-1">
              <p className={`text-[16px] font-semibold ${s.done ? 'text-[#4A4E55] line-through decoration-2' : ''}`}>{s.title}<span className="sr-only">{s.done ? ' (done)' : ''}</span></p>
              <p className="mt-0.5 text-[14px] leading-snug text-[#4A4E55]">{s.body}</p>
            </div>
            {!s.done && <Action item={s} primary={s.id === next} on={on} />}
          </li>
        ))}
      </ol>
      <p className="mt-4 text-[14px] text-[#4A4E55]">Questions? <Link href="/contact" className={`rounded font-medium text-black underline underline-offset-4 ${FOCUS}`}>Talk to us</Link>.</p>
    </section>
  );
}
