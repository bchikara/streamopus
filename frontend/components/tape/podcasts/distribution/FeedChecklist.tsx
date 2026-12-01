'use client';

import { Check, TriangleAlert, X } from 'lucide-react';
import { LIST_CARD } from '../../ui';
import { checklistSummary, type CheckState, type FeedCheckLine } from '@/lib/podcast/distributionState';

/**
 * The feed checklist. Pattern from GitHub's required checks and Vercel's
 * deploy checks: one line per rule with its state at the left, the failing
 * ones carry their fix right there (no separate help page), and a passing
 * line stays a single quiet row. Red only for a real failure (owner rule);
 * a warning is a black outline triangle.
 */

function Mark({ state }: { state: CheckState }) {
  if (state === 'pass') return <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000]"><Check size={14} aria-hidden /></span>;
  if (state === 'warn') return <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white"><TriangleAlert size={13} aria-hidden /></span>;
  return <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#FF3B1F] text-white"><X size={14} aria-hidden /></span>;
}

const STATE_WORD: Record<CheckState, string> = { pass: 'Passes', warn: 'Worth a look', fail: 'Fails' };

export function FeedChecklist({ checks }: { checks: FeedCheckLine[] }) {
  const summary = checklistSummary(checks);
  const order: Record<CheckState, number> = { fail: 0, warn: 1, pass: 2 };
  const sorted = [...checks].sort((a, b) => order[a.state] - order[b.state]);
  return (
    <section aria-labelledby="dist-checks">
      <h3 id="dist-checks" className="font-tape-display text-[22px] font-medium">Feed check</h3>
      <p className={`mt-1 text-[15px] ${summary.state === 'fail' ? 'font-medium text-black' : 'text-[#4A4E55]'}`} data-testid="dist-summary">{summary.text}</p>
      <ul className={`mt-3 ${LIST_CARD}`} data-testid="dist-checks">
        {sorted.map((c) => (
          <li key={c.id} className="flex gap-3 p-4" data-state={c.state}>
            <Mark state={c.state} />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-medium">{c.label}<span className="sr-only">: {STATE_WORD[c.state]}</span></p>
              <p className="break-words text-[14px] text-[#4A4E55]">{c.detail}</p>
              {c.fix && <p className={`mt-1 text-[14px] ${c.state === 'fail' ? 'text-[#C42A14]' : 'text-black'}`}>{c.fix}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
