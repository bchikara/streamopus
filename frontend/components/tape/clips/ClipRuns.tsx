'use client';

import { Quote } from 'lucide-react';
import { comingSoonLine } from '@/lib/availability';
import { clock, type RunGroup } from '@/lib/clips/directView';
import type { Moment } from '../library/data';
import { MomentCard, ReasonPills } from '../library/MomentCard';
import type { MomentActions } from '../library/useMomentActions';
import { FOCUS } from '../ui';

/**
 * The clips Find clips found, one group per search, newest first ("For
 * "pricing" (5)"), above Cue's own picks. Every card says WHY it was picked
 * and never shows a bare score (users distrust virality numbers): the lines
 * that matched, quoted with their time (Opus Clip ClipAnything's matched
 * moments, Riverside's transcript-backed clips), the signals as plain pills,
 * and the AI's one-line reason when it gave one. A search that matched words
 * because AI search is not on says so in one muted line.
 */

export const KEYWORD_LINE = `Matched by words in the transcript. ${comingSoonLine('AI search')}`;

function Why({ m, onQuote }: { m: Moment; onQuote: () => void }) {
  const d = m.direction;
  if (!d) return null;
  return (
    <div data-testid={`clip-why-${m.id}`} className="mt-2 space-y-1.5">
      {d.reason && <p className="text-[14px]">{d.reason}</p>}
      {d.lines.length > 0 && (
        <ul className="space-y-1" aria-label="Lines that matched">
          {d.lines.slice(0, 3).map((l) => (
            <li key={`${l.atSec}-${l.text}`}>
              <button type="button" onClick={onQuote} title="Preview this clip" className={`flex items-start gap-1.5 rounded-[8px] text-left text-[14px] text-[#2B2E33] hover:bg-[#F6F7F8] ${FOCUS}`}>
                <Quote size={13} aria-hidden className="mt-1 shrink-0 text-[#4A4E55]" />
                <span><span className="mr-1.5 tabular-nums text-[#4A4E55]">{clock(l.atSec)}</span>&ldquo;{l.text}&rdquo;</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ReasonPills reasons={m.reasons} testId={`clip-reasons-${m.id}`} />
    </div>
  );
}

export function ClipRuns({ groups, a, takeNo, othersOf, onAdd }: {
  groups: Array<RunGroup<Moment>>; a: MomentActions; takeNo: (id: string) => number; othersOf: (m: Moment) => number; onAdd?: (m: Moment) => void;
}) {
  if (!groups.length) return null;
  return (
    <div className="mb-8 space-y-6">
      {groups.map((g) => (
        <section key={g.runId} data-testid={`clip-run-${g.runId}`} aria-label={g.title}>
          <h3 className="font-tape-display text-[20px] font-medium">{g.title}</h3>
          {g.source === 'keyword' && <p data-testid="clip-run-keyword" className="mt-0.5 text-[14px] text-[#4A4E55]">{KEYWORD_LINE}</p>}
          {g.note && <p className="mt-2 rounded-[16px] bg-[#F6F7F8] p-4 text-[15px] text-[#4A4E55]">{g.note}</p>}
          {g.clips.length > 0 && (
            <ul className="mt-3 space-y-2">
              {g.clips.map((m) => (
                <MomentCard key={m.id} m={m} a={a} takeNo={takeNo(m.takeId)} others={othersOf(m)} onAdd={onAdd}
                  why={<Why m={m} onQuote={() => a.setOpenId(m.id)} />} />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
