'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { setOwnFor, type PictureKind } from '@/lib/edit/pictureOps';
import { CHECKBOX, FOCUS, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { BackgroundSection } from './BackgroundSection';
import { MaskSection } from './MaskSection';
import { ColorSection } from './ColorSection';
import { TOOL_BTN, usePictureTarget } from './controls';
import { EffectsSection } from './EffectsSection';
import { FramingSection } from './FramingSection';
import { GradeSection } from './GradeSection';
import { LookSection } from './LookSection';
import { MotionSection } from './MotionSection';
import { pictureUi } from './pictureUi';
import { PunchSection } from './PunchSection';
import { TileMotionSection } from './TileMotionSection';

/**
 * One person's picture: colour, look, grade, effects, framing, punch-ins and tile keyframes, opened from their row in People.
 *
 * Pattern (design-inspiration): iMovie's colour tools and Clipchamp's property panel put the
 * adjustments of the selected clip in the side panel with one-click fixes first and sliders to
 * refine, Reset at the top; Riverside's editor and iMovie's white balance act on the picture in the
 * viewer itself, so tools here (white point, reframe, punch-in focus) light up the person's tile
 * with a lime outline instead of opening a dialog. "Hold to compare" shows the untouched picture
 * while pressed (Lightroom's and VSCO's before/after), so the change is judged on the real frame.
 * Nothing blocks: Esc leaves a tool, every change is one undo step and saves itself.
 */

function Compare({ personId }: { personId: string }) {
  const hold = (on: boolean) => pictureUi.setBefore(on ? personId : null);
  return (
    <button type="button" className={TOOL_BTN} data-testid="picture-before" title="Hold to see the picture before your changes"
      onPointerDown={() => hold(true)} onPointerUp={() => hold(false)} onPointerLeave={() => hold(false)} onPointerCancel={() => hold(false)}
      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); hold(true); } }} onKeyUp={() => hold(false)} onBlur={() => hold(false)}>
      Hold to compare
    </button>
  );
}

export function PicturePanel({ editor, personId, onBack }: { editor: Editor; personId: string; onBack: () => void }) {
  const person = editor.sources.people.find((p) => p.id === personId);
  const kinds: PictureKind[] = [...(person?.video ? ['camera' as const] : []), ...(person?.screen ? ['screen' as const] : [])];
  const [kind, setKind] = useState<PictureKind>(kinds[0] ?? 'camera');
  const target = usePictureTarget(editor, personId, kind);
  // Leaving the inspector leaves any tool and the before view.
  useEffect(() => () => { pictureUi.setTool(null); pictureUi.setBefore(null); }, []);
  useEffect(() => { pictureUi.setTool(null); }, [kind, target.src]);
  const { store } = editor;
  const touched = Object.keys(target.picture).length > 0;
  const inAdded = target.here !== null && editor.sources.added.get(target.here)?.people.some((p) => p.id === personId);
  return (
    <div data-testid="picture-panel" className="m-3 tape-list divide-y divide-[#E3E5E8] rounded-[20px] border-[1.5px] border-black bg-white">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button type="button" onClick={onBack} aria-label="Back to People" className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><ArrowLeft size={16} aria-hidden /></button>
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold">{target.name}’s picture</h2>
        <button type="button" className="text-[12px] font-medium underline disabled:opacity-40 disabled:no-underline" disabled={!touched} data-testid="picture-reset"
          onClick={() => target.set({}, `Reset ${target.name}’s ${kind === 'screen' ? 'screen' : 'picture'}`)}>Reset</button>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5">
        {kinds.length > 1 && (
          <div role="radiogroup" aria-label="Which picture" className={SEGMENTED}>
            {kinds.map((k) => <button key={k} type="button" role="radio" aria-checked={kind === k} className={`${SEGMENT} !px-3 !py-1 !text-[12px]`} onClick={() => setKind(k)}>{k === 'camera' ? 'Camera' : 'Screen'}</button>)}
          </div>
        )}
        <Compare personId={personId} />
      </div>
      {inAdded && target.here && (
        <label className="flex items-center gap-2 px-3.5 py-2.5 text-[12px] text-[#4A4E55]">
          <input type="checkbox" className={CHECKBOX} checked={target.src !== null} data-testid="picture-own"
            onChange={(e) => store.commit(setOwnFor(store.doc, personId, target.here as string, e.target.checked), e.target.checked ? `${target.name}: own settings in ${editor.sources.name(target.here)}` : `${target.name}: same settings everywhere`)} />
          <span>Only in {editor.sources.name(target.here)} (a different camera or room)</span>
        </label>
      )}
      <ColorSection editor={editor} target={target} />
      {kind === 'camera' && <LookSection editor={editor} target={target} />}
      <GradeSection editor={editor} target={target} />
      <EffectsSection target={target} />
      <FramingSection editor={editor} target={target} />
      <BackgroundSection editor={editor} target={target} />
      <MaskSection target={target} />
      <MotionSection editor={editor} target={target} />
      <PunchSection editor={editor} target={target} />
      <TileMotionSection editor={editor} target={target} />
    </div>
  );
}
