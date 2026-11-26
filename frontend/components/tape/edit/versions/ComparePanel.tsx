'use client';

import { useCallback, useState } from 'react';
import { ArrowLeft, ArrowUpDown, Loader2 } from 'lucide-react';
import { cutNow, jumpTarget, rangeSummary, restorePart, type RangeChange } from '@/lib/edit/compareRanges';
import { GROUP_LABEL, GROUP_ORDER, type ChangeItem } from '@/lib/edit/compareSettings';
import { spoken } from '@/lib/edit/doc';
import { clock } from '@/lib/edit/exports';
import type { VersionSummary } from '@/lib/edit/versionsApi';
import { BTN_SECONDARY, FOCUS, LIST_CARD } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { CompareStrip, MARK_STYLE } from './CompareStrip';
import { CompareTranscript } from './CompareTranscript';
import { restoreWholeVersion, versionTitle } from './restore';
import { NOW, useCompare, type Comparison } from './useCompare';

/**
 * Compare a version with the edit now, or two versions. Patterns, from the
 * products people compare documents in: GitHub's one-line diff summary and
 * per-change revert ("Restore this part"), Google Docs' inline struck and
 * highlighted words, VS Code's overview ruler (the two-row strip). It opens
 * inside the Versions panel rather than over the editor, so the preview and
 * timeline stay in view and a click on any change shows that moment there.
 * Nothing is changed until a restore button is pressed; each is one undo step.
 */

const SMALL = `rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;
const PICK = `w-full min-w-0 rounded-[10px] border-[1.5px] border-black bg-white px-2 py-1.5 text-[13px] ${FOCUS}`;
const WORD: Record<RangeChange['kind'], string> = { removed: 'Cut', added: 'Restored', moved: 'Moved' };

function sideLabel(side: string, versions: VersionSummary[]): string {
  if (side === NOW) return 'Now';
  const v = versions.find((x) => x.id === side);
  return v ? versionTitle(v) : 'Version';
}

function SidePick({ id, label, value, versions, onPick }: { id: string; label: string; value: string; versions: VersionSummary[]; onPick: (v: string) => void }) {
  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return (
    <label htmlFor={id} className="block min-w-0 flex-1 space-y-1">
      <span className="block text-[11px] font-semibold text-[#6B6F76]">{label}</span>
      <select id={id} data-testid={id} value={value} onChange={(e) => onPick(e.target.value)} className={PICK}>
        <option value={NOW}>The edit now</option>
        {versions.map((v) => <option key={v.id} value={v.id}>{versionTitle(v)} · {when(v.createdAt)}</option>)}
      </select>
    </label>
  );
}

function PartRow({ c, editor, onJump, label }: { c: RangeChange; editor: Editor; onJump: (source: number) => void; label: string }) {
  const { store, source } = editor;
  const restorable = c.kind === 'removed' && cutNow(store.doc, c, source.duration);
  const restore = () => {
    const next = restorePart(store.doc, c, source.duration);
    if (!next) return;
    store.commit(next, `Restored ${spoken(c.length)} from “${label}”`);
    store.say(`Restored ${spoken(c.length)}. Undo takes it out again.`);
  };
  return (
    <li data-testid={`compare-part-${c.kind}`} className="flex items-center gap-2 px-3 py-2">
      <span aria-hidden className={`h-3 w-3 shrink-0 rounded-[3px] border ${MARK_STYLE[c.kind]}`} />
      <button type="button" onClick={() => onJump(c.start)} className={`min-w-0 flex-1 text-left text-[13px] hover:underline ${FOCUS}`}>
        {WORD[c.kind]} {spoken(c.length)} <span className="tabular-nums text-[#6B6F76]">at {clock(jumpTarget(store.doc, c.start))}</span>
      </button>
      {c.kind === 'removed' && (
        <button type="button" data-testid="compare-restore-part" disabled={!restorable} onClick={restore} className={SMALL}>
          {restorable ? 'Restore this part' : 'In the edit'}
        </button>
      )}
    </li>
  );
}

function Items({ items, onItem }: { items: ChangeItem[]; onItem: (c: ChangeItem) => void }) {
  if (items.length === 0) return <p className="text-[13px] text-[#4A4E55]">No other changes: titles, captions, sound, colour and layout are the same.</p>;
  return (
    <div className="space-y-2">
      {GROUP_ORDER.filter((g) => items.some((i) => i.group === g)).map((g) => (
        <section key={g} aria-label={GROUP_LABEL[g]}>
          <h4 className="mb-1 px-1 text-[11px] font-semibold text-[#6B6F76]">{GROUP_LABEL[g]}</h4>
          <ul className={`${LIST_CARD} !rounded-[14px]`}>
            {items.filter((i) => i.group === g).map((i) => {
              const jumps = i.at !== undefined || i.edited !== undefined;
              return (
                <li key={i.key} data-testid="compare-item">
                  {jumps
                    ? <button type="button" onClick={() => onItem(i)} className={`w-full px-3 py-1.5 text-left text-[13px] hover:bg-[#F6F7F8] ${FOCUS}`}>{i.text}</button>
                    : <p className="px-3 py-1.5 text-[13px]">{i.text}</p>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Body({ editor, cmp, labels, afterIsNow }: { editor: Editor; cmp: Comparison; labels: [string, string]; afterIsNow: boolean }) {
  const { player, store } = editor;
  const jump = useCallback((source: number) => { player.pause(); player.seek(jumpTarget(store.doc, source)); }, [player, store.doc]);
  const onItem = (i: ChangeItem) => {
    if (i.at !== undefined) jump(i.at);
    else if (i.edited !== undefined && afterIsNow) { player.pause(); player.seek(i.edited); }
  };
  if (cmp.before === 'loading' || cmp.after === 'loading') return <p className="text-[13px] text-[#6B6F76]">Loading the versions…</p>;
  if (cmp.before === 'failed' || cmp.after === 'failed' || !cmp.ranges) return <p className="text-[13px] text-[#6B6F76]">This version could not be read. Close and try again.</p>;
  const parts = [...cmp.ranges.removed, ...cmp.ranges.added, ...cmp.ranges.moved].sort((a, b) => a.start - b.start);
  return (
    <div className="space-y-4">
      <p data-testid="compare-summary" className="text-[14px] font-semibold leading-snug">{rangeSummary(cmp.ranges)}</p>
      <CompareStrip diff={cmp.ranges} beforeLabel={labels[0]} afterLabel={labels[1]} onJump={(c) => jump(c.start)} />
      {parts.length > 0 && (
        <section aria-label="Parts that changed">
          <h3 className="mb-1 px-1 text-[12px] font-semibold text-[#6B6F76]">Parts</h3>
          <ul className={`${LIST_CARD} max-h-64 overflow-y-auto !rounded-[14px]`}>
            {parts.map((c) => <PartRow key={`${c.kind}-${c.start}`} c={c} editor={editor} onJump={jump} label={labels[0]} />)}
          </ul>
        </section>
      )}
      <section aria-label="Other changes">
        <h3 className="mb-1 px-1 text-[12px] font-semibold text-[#6B6F76]">Other changes</h3>
        <Items items={cmp.items} onItem={onItem} />
      </section>
      <section aria-label="Words">
        <h3 className="mb-1 px-1 text-[12px] font-semibold text-[#6B6F76]">Words</h3>
        <CompareTranscript words={cmp.words} state={cmp.wordsState} onJump={jump} />
      </section>
    </div>
  );
}

export function ComparePanel({ editor, versions, first, onClose, onChanged }: { editor: Editor; versions: VersionSummary[]; first: string; onClose: () => void; onChanged: () => void }) {
  const [sides, setSides] = useState<[string, string]>([first, NOW]);
  const [busy, setBusy] = useState(false);
  const cmp = useCompare(editor, sides[0], sides[1]);
  const labels: [string, string] = [sideLabel(sides[0], versions), sideLabel(sides[1], versions)];
  const restorable = sides.map((s) => versions.find((v) => v.id === s && !v.current)).filter((v): v is VersionSummary => Boolean(v));
  const restore = async (v: VersionSummary) => { setBusy(true); const ok = await restoreWholeVersion(editor, v); setBusy(false); if (ok) { onChanged(); onClose(); } };
  return (
    <div data-testid="edit-version-compare" className="space-y-4 p-3">
      <button type="button" onClick={onClose} className={`inline-flex items-center gap-1.5 text-[13px] font-medium hover:underline ${FOCUS}`}><ArrowLeft size={14} aria-hidden /> Versions</button>
      <h3 className="font-tape-display text-[18px] font-medium tracking-[-0.01em]">Compare</h3>
      <div className="flex items-end gap-1.5">
        <SidePick id="compare-before" label="From" value={sides[0]} versions={versions} onPick={(v) => setSides([v, sides[1]])} />
        <button type="button" aria-label="Swap the two sides" title="Swap" onClick={() => setSides([sides[1], sides[0]])} className={`mb-0.5 shrink-0 rounded-full border-[1.5px] border-black bg-white p-1.5 hover:bg-[#F6F7F8] ${FOCUS}`}><ArrowUpDown size={14} aria-hidden /></button>
        <SidePick id="compare-after" label="To" value={sides[1]} versions={versions} onPick={(v) => setSides([sides[0], v])} />
      </div>
      {sides[0] === sides[1]
        ? <p className="text-[13px] text-[#4A4E55]">Pick two different sides to compare.</p>
        : <Body editor={editor} cmp={cmp} labels={labels} afterIsNow={sides[1] === NOW} />}
      {restorable.length > 0 && (
        <div className="space-y-1.5 border-t border-[#E3E5E8] pt-3">
          {restorable.map((v) => (
            <button key={v.id} type="button" data-testid="compare-restore-version" disabled={busy} onClick={() => void restore(v)} className={`${BTN_SECONDARY} w-full !py-1.5 !text-[13px]`}>
              {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null} Restore all of “{versionTitle(v)}”
            </button>
          ))}
          <p className="text-[12px] text-[#6B6F76]">Restoring keeps what you have now as a version first.</p>
        </div>
      )}
    </div>
  );
}
