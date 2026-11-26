'use client';

import { Play, Trash2 } from 'lucide-react';
import { joinsOf, lookOf, placedOf, setTransition, TRANSITION_NAMES, transitionInto } from '@/lib/edit/transitionOps';
import { MAX_TRANSITION_SEC, MIN_TRANSITION_SEC, showsBoth, TRANSITION_KINDS, type PlacedTransition, type TransitionKind } from '@/lib/edit/transitions';
import { timecode } from '@/lib/edit/timeline';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CARD_PICK, FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { SoundAcross } from './SoundAcross';
import { changeTransition, clearTransitions, makeDefault, playAround, removeTransition, transitionAll } from './ops';

/**
 * Transitions at cuts. Patterns borrowed (research 2026-11-23, docs/editor/EDITOR_GAPS_RESEARCH.md 2.4):
 * the transition lives on the cut and is picked there (iMovie, Clipchamp, Riverside); the five looks of iMovie for
 * iOS, each previewed by hovering its card (iMovie's skimming, Riverside's hover preview) and for real with Play;
 * one length slider; a default and "Apply to all cuts" (Descript, iMovie). It says plainly when a transition shows
 * footage that was cut, which is the complaint users make about iMovie and Premiere Elements, and offers to hold
 * the edge frames instead. Nothing blocks: notes are one calm line each.
 */

const H3 = 'text-[12px] font-semibold';
const NOTE = 'text-[12px] leading-snug text-[#4A4E55]';
const secs = (n: number) => `${Number(n.toFixed(2))} s`;

/** Two coloured frames that play the transition when the card is hovered or focused. */
const SWATCH_CSS = `
.tr-sw{position:relative;overflow:hidden;border-radius:6px;background:#fff;height:34px}
.tr-sw i{position:absolute;inset:0;display:block}
.tr-sw .a{background:#C7F000}.tr-sw .b{background:#2B2E33}.tr-sw .c{opacity:0}
.tr-sw[data-k=dissolve] .b{opacity:0}.tr-sw[data-k=push] .b{transform:translateX(100%)}.tr-sw[data-k=wipe] .b{clip-path:inset(0 0 0 100%)}
.tr-sw[data-k=black] .c{background:#000}.tr-sw[data-k=white] .c{background:#fff}.tr-sw[data-k=black] .b,.tr-sw[data-k=white] .b{opacity:0}
@keyframes tr-fade{0%,20%{opacity:0}80%,100%{opacity:1}}
@keyframes tr-push-a{0%,20%{transform:none}80%,100%{transform:translateX(-100%)}}
@keyframes tr-push-b{0%,20%{transform:translateX(100%)}80%,100%{transform:none}}
@keyframes tr-wipe{0%,20%{clip-path:inset(0 0 0 100%)}80%,100%{clip-path:inset(0 0 0 0)}}
@keyframes tr-dip{0%,20%{opacity:0}50%{opacity:1}80%,100%{opacity:0}}
@keyframes tr-dip-b{0%,49%{opacity:0}50%,100%{opacity:1}}
.group:hover .tr-sw[data-k=dissolve] .b,.group:focus-visible .tr-sw[data-k=dissolve] .b{animation:tr-fade 1.4s infinite}
.group:hover .tr-sw[data-k=push] .a,.group:focus-visible .tr-sw[data-k=push] .a{animation:tr-push-a 1.4s infinite}
.group:hover .tr-sw[data-k=push] .b,.group:focus-visible .tr-sw[data-k=push] .b{animation:tr-push-b 1.4s infinite}
.group:hover .tr-sw[data-k=wipe] .b,.group:focus-visible .tr-sw[data-k=wipe] .b{animation:tr-wipe 1.4s infinite}
.group:hover .tr-sw .c,.group:focus-visible .tr-sw .c{animation:tr-dip 1.4s infinite}
.group:hover .tr-sw[data-k=black] .b,.group:hover .tr-sw[data-k=white] .b,.group:focus-visible .tr-sw[data-k=black] .b,.group:focus-visible .tr-sw[data-k=white] .b{animation:tr-dip-b 1.4s infinite}
@media (prefers-reduced-motion: reduce){.tr-sw *{animation:none!important}}
`;

function Swatch({ kind }: { kind: TransitionKind }) {
  return <span aria-hidden data-k={kind} className="tr-sw block"><i className="a" /><i className="b" /><i className="c" /></span>;
}

function KindPicker({ value, onPick }: { value: TransitionKind | null; onPick: (k: TransitionKind) => void }) {
  return (
    <div role="radiogroup" aria-label="Transition" className="grid grid-cols-3 gap-1.5">
      {TRANSITION_KINDS.map((k) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} data-testid={`edit-transition-${k}`} onClick={() => onPick(k)} className={`group ${CARD_PICK} !rounded-[12px] !p-1.5 text-left`}>
          <Swatch kind={k} />
          <span className="mt-1 block text-[11px] font-medium leading-tight">{TRANSITION_NAMES[k]}</span>
        </button>
      ))}
    </div>
  );
}

/** One plain line about where the extra picture comes from, and whether the length had to give. */
function FootageNote({ p, hold }: { p: PlacedTransition; hold: boolean }) {
  if (p.halfFrames === 0) return <p className={NOTE}>The clips here are too short for a transition, so this cut plays as a plain cut.</p>;
  const lines: string[] = [];
  if (p.clipped) lines.push(`Shortened to ${secs(2 * p.half)}: it can be no longer than the shorter clip beside it.`);
  if (!showsBoth(p.kind)) lines.push('The first clip fades out, then the next fades in. No cut footage is used.');
  else if (hold) lines.push('Nothing you cut is shown: the last and first frames hold while they blend.');
  else {
    const spare = Math.max(p.spareA, p.spareB);
    if (spare > 0) lines.push(`Shows up to ${secs(spare)} of the footage you cut on each side, so both clips can play while they blend.`);
    if (p.heldA > 0.001 || p.heldB > 0.001) lines.push(`There is no more footage past this cut on ${p.heldA > 0.001 && p.heldB > 0.001 ? 'either side' : 'one side'}, so its edge frame holds for up to ${secs(Math.max(p.heldA, p.heldB))}.`);
  }
  return <>{lines.map((l) => <p key={l} className={NOTE}>{l}</p>)}</>;
}

function Picked({ editor, clip, placed }: { editor: Editor; clip: string; placed: PlacedTransition | undefined }) {
  const doc = editor.store.doc;
  const t = transitionInto(doc, clip);
  const join = joinsOf(doc).find((j) => j.clip === clip);
  if (!join) return <p className={NOTE}>This cut is gone.</p>;
  const n = joinsOf(doc).indexOf(join) + 1;
  return (
    <section aria-label="Picked cut" className="space-y-2.5">
      <h3 className={H3}>Cut {n} <span className="font-normal tabular-nums text-[#6B6F76]">at {timecode(join.at, true)}</span></h3>
      <KindPicker value={t?.kind ?? null} onPick={(k) => changeTransition(editor, clip, { kind: k }, `${TRANSITION_NAMES[k]} at a cut`)} />
      {t && placed && (
        <>
          <label className="block text-[12px] font-medium">
            <span className="flex justify-between"><span>Length</span><span className="tabular-nums text-[#4A4E55]" data-testid="edit-transition-length">{secs(t.dur)}</span></span>
            <input type="range" min={MIN_TRANSITION_SEC} max={MAX_TRANSITION_SEC} step={0.1} value={t.dur} aria-label="Transition length in seconds" aria-valuetext={secs(t.dur)}
              onChange={(e) => { const next = setTransition(editor.store.doc, clip, { dur: Number(e.target.value) }); if (next) editor.store.preview(next); }}
              onPointerUp={() => editor.store.settle('Changed a transition\'s length')} onKeyUp={() => editor.store.settle('Changed a transition\'s length')} onBlur={() => editor.store.settle('Changed a transition\'s length')} className="mt-1 w-full accent-black" />
          </label>
          <FootageNote p={placed} hold={t.hold === true} />
          {showsBoth(t.kind) && (
            <label className="flex items-center gap-2 text-[12px]">
              <input type="checkbox" checked={t.hold === true} data-testid="edit-transition-hold" onChange={(e) => changeTransition(editor, clip, { hold: e.target.checked }, e.target.checked ? 'Held the edge frames' : 'Used the cut footage')} className={`h-4 w-4 accent-black ${FOCUS}`} />
              Never show footage I cut (hold the edge frames)
            </label>
          )}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" data-testid="edit-transition-play" onClick={() => playAround(editor, join.at, placed.half)} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}><Play size={13} aria-hidden /> Play it</button>
            <button type="button" onClick={() => makeDefault(editor, clip)} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}>Make default</button>
            <button type="button" data-testid="edit-transition-remove" onClick={() => removeTransition(editor, clip)} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}><Trash2 size={13} aria-hidden /> Remove</button>
          </div>
        </>
      )}
      {!t && <p className={NOTE}>No transition here: it is a straight cut. Pick one above.</p>}
      <SoundAcross editor={editor} clip={clip} at={join.at} />
    </section>
  );
}

export function TransitionsPanel({ editor }: { editor: Editor }) {
  const doc = editor.store.doc;
  const joins = joinsOf(doc);
  const placed = placedOf(doc, editor.source.duration);
  const look = lookOf(doc);
  const picked = editor.selection?.kind === 'join' ? editor.selection.id : null;
  return (
    <div className="space-y-4 p-4">
      <style>{SWATCH_CSS}</style>
      {picked ? <Picked editor={editor} clip={picked} placed={placed.find((p) => p.clip === picked)} /> : (
        <p className={NOTE}>{joins.length ? 'Pick a cut on the timeline: hover between two clips and click +, or click a transition to change it.' : 'There are no cuts yet. Split or trim the edit and the cuts between clips can get a transition.'}</p>
      )}
      <section aria-label="Every cut" className="space-y-2 border-t border-[#E3E5E8] pt-3">
        <h3 className={H3}>Every cut</h3>
        <p className={NOTE}><span data-testid="edit-transition-count">{placed.length} of {joins.length}</span> cuts have a transition. New ones are a {TRANSITION_NAMES[look.kind].toLowerCase()}, {secs(look.dur)}.</p>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" data-testid="edit-transition-all" disabled={!joins.length} onClick={() => transitionAll(editor)} className={`${BTN_PRIMARY_SM} !text-[13px]`}>Apply to all cuts</button>
          <button type="button" disabled={!placed.length} onClick={() => clearTransitions(editor)} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}>Remove all</button>
        </div>
        <p className={NOTE}>Every cut also gets a 20 ms sound crossfade, so cut words never click.</p>
      </section>
    </div>
  );
}
