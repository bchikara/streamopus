'use client';

import type { DiffParagraph, DiffRun, WordDiff } from '@/lib/edit/compareWords';
import { SOURCE_STRIDE } from '@/lib/edit/doc';
import { clock } from '@/lib/edit/exports';
import { FOCUS } from '@/components/tape/ui';

/**
 * The words that changed, in take order, one paragraph per speaker turn:
 * struck through for words cut, highlighted for words brought back (Google
 * Docs' suggestion marks and Descript's struck words). Unchanged words around
 * a change stay for context; longer unchanged stretches fold to "...".
 * Clicking a word puts the playhead there.
 */

const RUN: Record<Exclude<DiffRun['mark'], 'skip'>, string> = {
  same: 'text-[#2B2E33]',
  cut: 'rounded-[3px] bg-[#FBE1DB] text-[#7A2A1A] line-through decoration-[#B4442E] decoration-[1.5px]',
  restored: 'rounded-[3px] bg-[#EAF9A6] text-black underline decoration-[#7A9400] decoration-[1.5px] underline-offset-2',
};
const SAID: Record<Exclude<DiffRun['mark'], 'skip'>, string> = { same: '', cut: 'Cut: ', restored: 'Restored: ' };

function Paragraph({ p, onJump }: { p: DiffParagraph; onJump: (source: number) => void }) {
  return (
    <li className="space-y-0.5">
      <p className="text-[11px] font-semibold text-[#6B6F76]">{p.speaker || 'Speaker'} · {clock(p.start % SOURCE_STRIDE)}</p>
      <p className="text-[13px] leading-[1.6]">
        {p.runs.map((r) => (r.mark === 'skip'
          ? <span key={`s${r.from}`} className="text-[#6B6F76]" title={`${r.count} words unchanged`}> … </span>
          : (
            <span key={`${r.mark}${r.from}`}>
              {' '}
              <button type="button" data-testid={`compare-word-${r.mark}`} onClick={() => onJump(r.start)} className={`px-[1px] text-left ${RUN[r.mark]} hover:outline hover:outline-1 hover:outline-[#C9CDD2] ${FOCUS}`}>
                {SAID[r.mark] && <span className="sr-only">{SAID[r.mark]}</span>}{r.text}
              </button>
            </span>
          )))}
      </p>
    </li>
  );
}

export function CompareTranscript({ words, state, onJump }: { words: WordDiff | null; state: 'loading' | 'ready' | 'none' | 'failed'; onJump: (source: number) => void }) {
  if (state === 'loading') return <p className="text-[13px] text-[#6B6F76]">Loading the transcript…</p>;
  if (state === 'failed') return <p className="text-[13px] text-[#6B6F76]">The transcript could not be loaded, so only the parts below are compared.</p>;
  if (state === 'none' || !words) return <p className="text-[13px] text-[#6B6F76]">This take has no transcript yet, so words are not compared.</p>;
  if (words.paragraphs.length === 0) return <p data-testid="compare-words-same" className="text-[13px] text-[#4A4E55]">Every word plays the same in both.</p>;
  return (
    <div className="space-y-2">
      <p className="text-[12px] text-[#4A4E55]">{words.cutWords} {words.cutWords === 1 ? 'word' : 'words'} cut, {words.restoredWords} restored</p>
      <ol data-testid="compare-transcript" className="space-y-3">
        {words.paragraphs.map((p) => <Paragraph key={`${p.speaker}${p.start}`} p={p} onJump={onJump} />)}
      </ol>
    </div>
  );
}
