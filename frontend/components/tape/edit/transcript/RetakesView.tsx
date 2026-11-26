'use client';

import { useEffect, useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import { spoken, totalLength, type EditDoc } from '@/lib/edit/doc';
import { acceptAll, acceptRetake, dullApplied, dullSaves, restoreDull, restoreRetake, retakeState, tightenDull, type Chosen, type DullStretch, type RetakeGroup } from '@/lib/edit/retakes';
import type { TextOptions, TextWord, WordMap } from '@/lib/edit/text';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, LIST_CARD } from '@/components/tape/ui';
import { DullCard, RetakeCard, SMALL } from './RetakeItems';
import type { RetakesState } from './useRetakes';

/**
 * Find retakes and Tighten. Retakes follow Descript's Remove retakes (the
 * last complete attempt is kept, the others go as ordinary cuts) with
 * Riverside's review-before-apply: every group is shown with its attempts,
 * the earlier ones struck through as a preview here and in the transcript,
 * and nothing changes until Accept or Accept all. Slow and crosstalk
 * stretches follow DaVinci Resolve's Boring Detector: flagged, never removed;
 * the action shortens (pauses to a beat, or crosstalk to its edges) and the
 * person decides. Everything is one undo step and restorable from here.
 * Found from the words and the sound; the AI check is optional and says so
 * calmly when it is not set up.
 */

interface Props {
  retakes: RetakesState;
  words: ReadonlyArray<TextWord>;
  doc: EditDoc;
  map: WordMap;
  opts: TextOptions;
  onChange: (next: EditDoc, label: string) => void;
  onPlay: (sourceSec: number) => void;
  onSay: (text: string) => void;
  /** Selects words from..to in the transcript and shows them. */
  onShow: (from: number, to: number) => void;
  nameOf: (speaker: string | undefined) => string | null;
  sourceOf?: (sourceSec: number) => string | null;
}

const FULL = 'This edit has as many cuts as it can hold.';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function AiLine({ retakes, any }: { retakes: RetakesState; any: boolean }) {
  const ai = retakes.found?.ai;
  const s = retakes.ai;
  if (!ai) return null;
  if (!ai.available || s.state === 'off') {
    return <p data-testid="retakes-ai-off" className="px-1 text-[12px] text-[#6B6F76]">{s.state === 'off' ? s.message : ai.message ?? 'AI review is not set up on this server'}, so these come from the words and the sound only.</p>;
  }
  if (!any) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 text-[12px] text-[#4A4E55]">
      <button type="button" className={SMALL} disabled={s.state === 'checking'} onClick={() => void retakes.refine()}>
        {s.state === 'checking' ? <Loader2 size={12} className="mr-1 inline animate-spin" aria-hidden /> : null}Double-check with AI
      </button>
      {s.state === 'done' && <span role="status">{s.changed === 0 ? 'The AI agrees with every suggestion.' : `The AI changed ${plural(s.changed, 'suggestion', 'suggestions')}.`}</span>}
      {s.state === 'failed' && <span role="status">{s.message}</span>}
    </div>
  );
}

function useLists(retakes: RetakesState, doc: EditDoc, map: WordMap) {
  const { found, dismissed, keeperOf } = retakes;
  const groups = useMemo(() => (found?.retakes ?? []).filter((g) => !dismissed.has(g.id)), [found, dismissed]);
  const chosen: Chosen[] = useMemo(() => groups.map((g) => ({ group: g, keeper: keeperOf(g) })), [groups, keeperOf]);
  const pending = useMemo(() => chosen.filter((c) => retakeState(map, c.group, c.keeper) === 'pending'), [chosen, map]);
  const dull = useMemo(() => (found?.dull ?? []).filter((d) => !dismissed.has(d.id)).map((d) => ({ d, applied: dullApplied(doc, d), saves: dullSaves(doc, d) })), [found, dismissed, doc]);
  return { groups, chosen, pending, dull, hidden: (found?.retakes.length ?? 0) + (found?.dull.length ?? 0) - groups.length - dull.length };
}

interface DullProps extends Pick<Props, 'retakes' | 'doc' | 'opts' | 'onChange' | 'onPlay' | 'onSay' | 'onShow' | 'sourceOf'> {
  dull: ReadonlyArray<{ d: DullStretch; applied: boolean; saves: number }>;
}

function DullSection({ retakes, dull, doc, opts, onChange, onPlay, onSay, onShow, sourceOf }: DullProps) {
  const found = retakes.found;
  const tighten = (d: DullStretch) => { const next = tightenDull(doc, d); if (!next) { onSay('Nothing left to tighten there.'); return; } onChange(next, d.kind === 'crosstalk' ? 'Shortened crosstalk' : 'Tightened pauses'); };
  const untighten = (d: DullStretch) => { const next = restoreDull(doc, d, opts); if (next) onChange(next, 'Restored a slow stretch'); };
  return (
    <section aria-label="Slow stretches" data-testid="dull-group" className={LIST_CARD}>
      <div className="space-y-1.5 p-3.5">
        <div className="flex items-center gap-2"><h3 className="text-[14px] font-semibold">Slow stretches</h3><span className={CHIP} data-testid="dull-count">{dull.length}</span></div>
        <p className="text-[13px] text-[#4A4E55]">{dull.length === 0 ? 'Nothing drags.' : 'Suggestions to shorten, not remove. Long silences are in Clean up.'}</p>
        {found?.levels === 'preparing' && <p className="text-[12px] text-[#6B6F76]">Still reading the sound; this list may change.</p>}
      </div>
      {dull.length > 0 && (
        <ul aria-label="Slow stretches to review" className="max-h-[40vh] divide-y divide-[#E3E5E8] overflow-y-auto border-t border-[#E3E5E8]">
          {dull.map(({ d, applied, saves }) => <DullCard key={d.id} d={d} applied={applied} saves={saves} source={sourceOf?.(d.start) ?? null} onPlay={onPlay}
            onTighten={() => tighten(d)} onRestore={() => untighten(d)} onShow={() => onShow(d.wordFrom, d.wordTo)} onDismiss={() => retakes.dismiss(d.id)} />)}
        </ul>
      )}
    </section>
  );
}

export function RetakesView({ retakes, words, doc, map, opts, onChange, onPlay, onSay, onShow, nameOf, sourceOf }: Props) {
  const { status, found, look } = retakes;
  useEffect(() => { if (status === 'idle') look(); }, [status, look]);
  const { groups, pending, dull, hidden } = useLists(retakes, doc, map);
  const preview = useMemo(() => (pending.length ? acceptAll(doc, words, pending, opts) : null), [doc, words, pending, opts]);

  if (status === 'idle' || status === 'looking') return <p role="status" className="p-4 text-[14px] text-[#4A4E55]">Looking for retakes and slow stretches…</p>;
  if (status === 'failed' || !found) {
    return (
      <div className="space-y-3 p-4">
        <p role="status" className="text-[14px] text-[#4A4E55]">Could not look for retakes right now.</p>
        <button type="button" className={BTN_SECONDARY} onClick={look}>Try again</button>
      </div>
    );
  }
  const accept = (g: RetakeGroup, k: number) => {
    const next = acceptRetake(doc, words, map, g, k, opts);
    if (!next) { onSay(retakeState(map, g, k) === 'blocked' ? 'The attempt to keep is cut. Restore it first.' : FULL); return; }
    onChange(next, 'Removed a retake');
  };
  const restore = (g: RetakeGroup, k: number) => { const next = restoreRetake(doc, words, g, k, opts); if (next) onChange(next, 'Restored a retake'); };
  const acceptEvery = () => {
    const made = acceptAll(doc, words, pending, opts);
    if (!made) { onSay('Nothing left to remove.'); return; }
    onChange(made.doc, `Removed ${plural(made.places, 'retake', 'retakes')}`);
    if (made.skipped > 0) onSay(`${made.skipped} left in place: the attempt to keep is cut, or ${FULL.toLowerCase()}`);
  };

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3" data-testid="retakes-view">
      <section aria-label="Retakes" data-testid="retakes-group" className={LIST_CARD}>
        <div className="space-y-2.5 p-3.5">
          <div className="flex items-center gap-2"><h3 className="text-[14px] font-semibold">Retakes</h3><span className={CHIP} data-testid="retakes-count">{groups.length}</span></div>
          {groups.length === 0 ? <p className="text-[13px] text-[#4A4E55]">{found.hasWords ? 'Nobody starts a passage over.' : 'Retakes are found from the transcript, and there is none yet.'}</p> : (
            <>
              <p className="text-[13px] text-[#4A4E55]" data-testid="retakes-totals">{preview ? `Removes ${spoken(preview.seconds)} in ${plural(preview.places, 'place', 'places')}. The last complete attempt is kept.` : 'All handled. Each one can be restored below.'}</p>
              <button type="button" data-testid="retakes-accept-all" className={BTN_PRIMARY_SM} disabled={pending.length === 0} onClick={acceptEvery}>Accept all{pending.length > 0 && pending.length < groups.length ? ` ${pending.length}` : ''}</button>
            </>
          )}
        </div>
        {groups.length > 0 && (
          <ul aria-label="Retakes to review" className="max-h-[52vh] divide-y divide-[#E3E5E8] overflow-y-auto border-t border-[#E3E5E8]">
            {groups.map((g) => {
              const k = retakes.keeperOf(g);
              return <RetakeCard key={g.id} g={g} keeper={k} words={words} map={map} name={nameOf(g.speaker)} source={sourceOf?.(g.attempts[0].start) ?? null} onPlay={onPlay}
                onAccept={() => accept(g, k)} onRestore={() => restore(g, k)} onKeepBoth={() => { retakes.dismiss(g.id); onSay('Kept both.'); }} onUse={(n) => retakes.setKeeper(g.id, n)} />;
            })}
          </ul>
        )}
      </section>
      <DullSection retakes={retakes} dull={dull} doc={doc} opts={opts} onChange={onChange} onPlay={onPlay} onSay={onSay} onShow={onShow} sourceOf={sourceOf} />
      {hidden > 0 && <button type="button" className={`${SMALL} mx-1`} onClick={retakes.bringBack}>Show {plural(hidden, 'set-aside suggestion', 'set-aside suggestions')} again</button>}
      <AiLine retakes={retakes} any={groups.length > 0} />
      <p className="px-1 text-[12px] text-[#6B6F76]">Removed parts stay in the transcript, struck through, and come back with Restore or undo. Total now {spoken(totalLength(doc))}.</p>
    </div>
  );
}
