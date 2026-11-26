'use client';

import { useState } from 'react';
import { Play } from 'lucide-react';
import { clearJl, jlBlocked, jlLimit, jlOf, setJl, type JlKind, type JlResult } from '@/lib/edit/jlCut';
import { BTN_SECONDARY, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { playAround } from './ops';

/**
 * The sound across a cut: plain, J-cut or L-cut, with how far (lib/edit/jlCut.ts). Premiere and DaVinci make a J or L
 * cut by unlinking and rolling the sound; here it is one choice on the cut, next to its transition, with one slider
 * in frames (editors think of these in frames: 6 to 15 is usual). The slider shows live and is one undo step.
 */

const NOTE = 'text-[12px] leading-snug text-[#4A4E55]';
const FPS = 30;
const START_FRAMES = 12;
const KINDS: ReadonlyArray<{ id: JlKind | null; label: string }> = [{ id: null, label: 'Plain' }, { id: 'j', label: 'J-cut' }, { id: 'l', label: 'L-cut' }];
const frames = (sec: number) => Math.round(sec * FPS);

export function SoundAcross({ editor, clip, at, title = 'Sound across the cut' }: { editor: Editor; clip: string; /** Where the cut is, EDITED seconds. */ at: number; title?: string }) {
  const { store, source } = editor;
  const doc = store.doc;
  const now = jlOf(doc, clip);
  const [want, setWant] = useState<JlKind>('j');
  const kind = now.kind ?? want;
  const blocked = jlBlocked(doc, clip);
  const limit = jlLimit(doc, clip, kind, source.duration);
  const done = (r: JlResult) => { if (r.ok) store.commit(r.doc, r.label); else store.say(r.message); };
  const pick = (k: JlKind | null) => {
    if (k === null) { if (now.kind) done(clearJl(doc, clip)); return; }
    setWant(k);
    const room = jlLimit(doc, clip, k, source.duration);
    done(setJl(doc, clip, k, Math.min(room, now.sec > 0 ? now.sec : START_FRAMES / FPS), source.duration));
  };
  const drag = (f: number) => {
    const r = setJl(store.doc, clip, kind, Math.max(1, f) / FPS, source.duration);
    if (r.ok) store.preview(r.doc);
  };
  const settle = () => store.settle(now.kind ? `${now.kind === 'j' ? 'J' : 'L'}-cut, ${frames(now.sec)} frames` : 'Sound cuts with the picture');
  return (
    <section aria-label="Sound across the cut" className="space-y-2 border-t border-[#E3E5E8] pt-3">
      <h3 className="text-[12px] font-semibold">{title}</h3>
      <div role="radiogroup" aria-label="Sound across the cut" className={`${SEGMENTED} w-fit`}>
        {KINDS.map((k) => (
          <button key={k.label} type="button" role="radio" aria-checked={now.kind === k.id} data-testid={`edit-jl-${k.id ?? 'plain'}`} disabled={k.id !== null && blocked !== null}
            onClick={() => pick(k.id)} className={`${SEGMENT} !px-3 !py-1 !text-[13px] disabled:opacity-40`}>{k.label}</button>
        ))}
      </div>
      {blocked && <p className={NOTE}>{blocked}</p>}
      {!blocked && now.kind && (
        <label className="block text-[12px] font-medium">
          <span className="flex justify-between"><span>{now.kind === 'j' ? 'Next sound starts early by' : 'Sound runs on by'}</span><span className="tabular-nums text-[#4A4E55]" data-testid="edit-jl-frames">{frames(now.sec)} frames</span></span>
          <input type="range" min={1} max={Math.max(1, frames(limit))} step={1} value={frames(now.sec)} aria-label={`${now.kind === 'j' ? 'J' : 'L'}-cut length in frames`} aria-valuetext={`${frames(now.sec)} frames`} data-testid="edit-jl-amount"
            onChange={(e) => drag(Number(e.target.value))} onPointerUp={settle} onKeyUp={settle} onBlur={settle} className="mt-1 w-full accent-black" />
        </label>
      )}
      {!blocked && now.kind && (
        <>
          <p className={NOTE}>{now.kind === 'j' ? 'You hear the next clip before you see it. ' : 'The first clip is still heard over the next picture. '}Both clips&apos; sounds are now rows under the timeline; pick Plain to put them back.</p>
          <button type="button" data-testid="edit-jl-play" onClick={() => playAround(editor, at, now.sec)} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}><Play size={13} aria-hidden /> Play it</button>
        </>
      )}
      {!blocked && !now.kind && <p className={NOTE}>The sound cuts with the picture. A J-cut brings the next voice in early; an L-cut lets this one run on.</p>}
    </section>
  );
}
