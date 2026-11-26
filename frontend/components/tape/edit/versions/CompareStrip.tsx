'use client';

import type { RangeChange, RangeDiff } from '@/lib/edit/compareRanges';
import { spoken } from '@/lib/edit/doc';
import { FOCUS } from '@/components/tape/ui';

/**
 * Before and after as two thin rows, each as long as that edit plays, with
 * the parts that differ marked where they sit (the overview ruler of a code
 * diff in VS Code and GitHub: see where the changes are before reading
 * them). Removed parts are marked on the top row, added parts on the bottom,
 * moved parts on both. Every mark is a button that puts the playhead there.
 */

export const MARK_STYLE: Record<RangeChange['kind'], string> = {
  removed: 'bg-[#F0A595] border-[#B4442E]',
  added: 'bg-[#C7F000] border-black',
  moved: 'bg-[#9EC2F5] border-[#2D5FA8]',
};
const WORD: Record<RangeChange['kind'], string> = { removed: 'Cut', added: 'Restored', moved: 'Moved' };

function Row({ label, length, scale, marks, onJump, testid }: { label: string; length: number; scale: number; marks: Array<{ c: RangeChange; from: number; to: number }>; onJump: (c: RangeChange) => void; testid: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-[11px] font-medium text-[#4A4E55]">{label}</span>
      <div data-testid={testid} className="relative h-4 min-w-0 flex-1">
        <div className="absolute inset-y-0 left-0 rounded-[4px] bg-[#E3E5E8]" style={{ width: `${scale > 0 ? (length / scale) * 100 : 0}%` }} />
        {marks.map(({ c, from, to }, i) => (
          <button
            key={`${c.kind}-${c.start}-${i}`} type="button" data-testid={`compare-mark-${c.kind}`} onClick={() => onJump(c)}
            title={`${WORD[c.kind]} ${spoken(c.length)}`} aria-label={`${WORD[c.kind]} ${spoken(c.length)}: go there`}
            className={`absolute inset-y-0 min-w-[3px] rounded-[2px] border ${MARK_STYLE[c.kind]} ${FOCUS}`}
            style={{ left: `${(from / scale) * 100}%`, width: `${Math.max(0, ((to - from) / scale) * 100)}%` }}
          />
        ))}
      </div>
    </div>
  );
}

export function CompareStrip({ diff, beforeLabel, afterLabel, onJump }: { diff: RangeDiff; beforeLabel: string; afterLabel: string; onJump: (c: RangeChange) => void }) {
  const scale = Math.max(diff.lengthBefore, diff.lengthAfter, 0.001);
  const top = [...diff.removed, ...diff.moved].flatMap((c) => c.before.map(([from, to]) => ({ c, from, to })));
  const bottom = [...diff.added, ...diff.moved].flatMap((c) => c.after.map(([from, to]) => ({ c, from, to })));
  return (
    <div className="space-y-1.5" aria-label="Where the changes are">
      <Row label={beforeLabel} length={diff.lengthBefore} scale={scale} marks={top} onJump={onJump} testid="compare-strip-before" />
      <Row label={afterLabel} length={diff.lengthAfter} scale={scale} marks={bottom} onJump={onJump} testid="compare-strip-after" />
      <p className="flex flex-wrap gap-x-3 gap-y-1 pl-14 text-[11px] text-[#4A4E55]">
        {(['removed', 'added', 'moved'] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1"><span aria-hidden className={`inline-block h-2.5 w-2.5 rounded-[2px] border ${MARK_STYLE[k]}`} />{WORD[k]}</span>
        ))}
      </p>
    </div>
  );
}
