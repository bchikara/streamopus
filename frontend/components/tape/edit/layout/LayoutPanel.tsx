'use client';

import { useState } from 'react';
import { Loader2, Wand2 } from 'lucide-react';
import { editedToSource, layoutAt, type LayoutKind } from '@/lib/edit/doc';
import type { FollowOptions } from '@/lib/edit/follow';
import { canvasOf, featuredIndex, seatRects } from '@/lib/edit/layout';
import { LAYOUT_LABEL, sections, setLayoutAll, setLayoutEdited, setLayoutRange, setSection, type Look, type Section } from '@/lib/edit/layouts';
import { timecode } from '@/lib/edit/timeline';
import { FIELD, LABEL } from '@/components/tape/setups/scenes/SourceFields';
import { BTN_SECONDARY, FOCUS, SEGMENT } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { seatsOf } from '../preview/seats';
import { useEditedTime } from '../usePlayer';
import { useFollow } from './useFollow';

/**
 * Layout over time. Riverside's and Descript's pattern: pick a layout from a
 * row of small pictures and it applies to the scene you are in; here a scene
 * is a "section" in the timeline's Layout row. What a pick changes is always
 * visible and can be switched: this section, from the playhead on, the
 * selected range, or the whole edit. The pictures are drawn from the real
 * seat maths for this take and canvas, so they show what you will get.
 * Follow the speaker (Riverside Smart layouts, Descript automatic multicam)
 * writes ordinary sections, so every switch can be changed by hand after.
 */

type Scope = 'section' | 'playhead' | 'range' | 'all';
const KINDS: LayoutKind[] = ['grid', 'speaker', 'solo', 'split', 'pip', 'screen'];
const HINT: Record<LayoutKind, string> = {
  grid: 'Everyone, the same size', speaker: 'One person large, the others beside', solo: 'One person fills the frame', split: 'Equal halves, side by side or stacked',
  pip: 'One person fills the frame, the others in small insets', screen: 'The shared screen large, people small',
};
const PACES: Array<{ id: string; label: string; minShot: number }> = [{ id: 'calm', label: 'Calm (shots of 4 s or more)', minShot: 4 }, { id: 'normal', label: 'Normal (2.5 s or more)', minShot: 2.5 }, { id: 'lively', label: 'Lively (1.6 s or more)', minShot: 1.6 }];
const STYLES: Array<{ id: FollowOptions['style']; label: string }> = [{ id: 'solo', label: 'Full screen' }, { id: 'speaker', label: 'Large, with the others beside' }, { id: 'pip', label: 'Full screen, others in insets' }];
const H3 = 'text-[12px] font-semibold';

function Diagram({ editor, kind, focus }: { editor: Editor; kind: LayoutKind; focus?: string }) {
  const { source, store } = editor;
  const seats = seatsOf(source, store.doc);
  const canvas = canvasOf(store.doc.format);
  const rects = seatRects(seats, { kind, focus }, store.doc.format);
  const first = featuredIndex(seats, kind, focus);
  return (
    <span aria-hidden className="relative mx-auto block h-[42px] overflow-hidden rounded-[5px] bg-[#121316]" style={{ aspectRatio: `${canvas.w} / ${canvas.h}` }}>
      {rects.map((r, i) => r.w > 0 && <span key={seats[i].id} className="absolute rounded-[1.5px]" style={{ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%`, zIndex: r.z, background: kind !== 'grid' && kind !== 'split' && i === first ? '#C7F000' : '#9AA0A8', boxShadow: r.z ? '0 0 0 1px #121316' : undefined }} />)}
    </span>
  );
}

/** What a pick will change, and the layout there now. */
function useTarget(editor: Editor, choice: Scope | null) {
  const { store, source, selection, player } = editor;
  const t = useEditedTime(player, 5);
  const doc = store.doc;
  const all = sections(doc, source.duration);
  const at = editedToSource(doc, t);
  const picked = selection?.kind === 'layout' ? all.find((s) => s.id === selection.id) : undefined;
  const here = all.find((s) => at >= s.start - 0.0005 && at < s.end) ?? all[all.length - 1];
  const range = selection?.kind === 'range' ? selection : null;
  const scope: Scope = choice === 'range' && !range ? 'playhead' : choice ?? (range ? 'range' : picked ? 'section' : 'playhead');
  const section: Section = picked ?? here;
  const now: Look = scope === 'section' ? section : scope === 'range' && range ? layoutAt(doc, editedToSource(doc, range.from)) : here;
  return { scope, section, now, range, at, t, count: all.length };
}

function FollowCard({ editor }: { editor: Editor }) {
  const { state, run } = useFollow(editor);
  const [style, setStyle] = useState<FollowOptions['style']>('solo');
  const [pace, setPace] = useState('normal');
  const voices = editor.source.people.filter((p) => p.audio || p.video?.hasAudio).length;
  if (voices < 2) return <p className="text-[12px] leading-snug text-[#6B6F76]">Follow the speaker needs two or more people with sound. This take has {voices === 1 ? 'one' : 'none'}.</p>;
  return (
    <>
      <p className="text-[12px] leading-snug text-[#4A4E55]">Switches to whoever is talking, over the whole take, and shows everyone when people talk over each other. Each switch becomes a section you can change. One undo takes it all back.</p>
      <label className={LABEL}>Show the speaker<select value={style} onChange={(e) => setStyle(e.target.value as FollowOptions['style'])} className={`${FIELD} mt-0.5`}>{STYLES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      <label className={LABEL}>Pace<select value={pace} onChange={(e) => setPace(e.target.value)} className={`${FIELD} mt-0.5`}>{PACES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      <button type="button" data-testid="edit-follow" disabled={state.step === 'working'} onClick={() => void run({ style, minShot: PACES.find((p) => p.id === pace)?.minShot ?? 2.5 })} className={`${BTN_SECONDARY} w-full`}>
        {state.step === 'working' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Wand2 size={14} aria-hidden />} Follow the speaker
      </button>
      <p role="status" data-testid="edit-follow-status" className={`min-h-[16px] text-[12px] leading-snug ${state.step === 'failed' ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>
        {state.step === 'working' ? 'Listening to who is talking…' : state.step === 'done' ? `Made ${state.sections} section${state.sections === 1 ? '' : 's'} from ${state.from === 'transcript' ? 'the transcript' : 'each person’s sound'}.` : state.step === 'failed' ? state.message : ''}
      </p>
    </>
  );
}

/**
 * Over a clip of another take or file (lib/edit/sources.ts) the panel says plainly what it shows
 * instead of offering choices that would change the take's own sections: an added source starts in a
 * grid of its own people (a lone picture fills the frame), and picking layouts for it is not built yet.
 */
export function LayoutPanel({ editor }: { editor: Editor }) {
  const t = useEditedTime(editor.player, 5);
  const here = editor.sources.at(editedToSource(editor.store.doc, t));
  if (here.id === null) return <TakeLayoutPanel editor={editor} />;
  return (
    <div className="bg-white px-4 py-4">
      <h3 className={H3}>Layout</h3>
      <p data-testid="edit-layout-added" className="mt-2 text-[12px] leading-snug text-[#4A4E55]">The playhead is on {editor.sources.name(here.id)}, added from the show. It shows everyone in it in a grid (one person fills the frame). Choosing layouts and Follow the speaker work on the edit&rsquo;s own take for now; move the playhead onto it to change them.</p>
    </div>
  );
}

function TakeLayoutPanel({ editor }: { editor: Editor }) {
  const { store, source, select } = editor;
  const [choice, setChoice] = useState<Scope | null>(null);
  const target = useTarget(editor, choice);
  const { scope, section, now, range } = target;
  const doc = store.doc;
  const people = source.people.filter((p) => !doc.people[p.id]?.hidden);
  const hasScreen = source.people.some((p) => p.screen);

  const apply = (look: Look) => {
    const next = scope === 'section' ? setSection(doc, section.id, look)
      : scope === 'range' && range ? setLayoutEdited(doc, range.from, range.to, look, source.duration)
        : scope === 'all' ? setLayoutAll(doc, look) : setLayoutRange(doc, target.at, source.duration, look, source.duration);
    if (!next) return;
    store.commit(next, `Layout: ${LAYOUT_LABEL[look.kind]}`);
    // The section just made is picked, so the next change (who is large) goes to it.
    const at = scope === 'range' && range ? editedToSource(doc, Math.min(range.from, range.to)) : scope === 'all' ? 0 : scope === 'section' ? section.start : target.at;
    const made = sections(next, source.duration).find((s) => at + 0.02 >= s.start && at + 0.02 < s.end);
    select(made ? { kind: 'layout', id: made.id } : null);
    setChoice(null);
  };

  const scopes: Array<{ id: Scope; label: string; title: string }> = [
    { id: 'section', label: 'This section', title: `${timecode(section.start)} to ${timecode(section.end)} of the take` },
    { id: 'playhead', label: 'From the playhead', title: 'From the playhead to the end' },
    ...(range ? [{ id: 'range' as const, label: 'Selected range', title: `${timecode(range.from)} to ${timecode(range.to)}` }] : []),
    { id: 'all', label: 'Whole edit', title: 'One layout from start to end' },
  ];
  const usesFocus = now.kind !== 'grid' && people.length > 1;
  // One person and no shared screen (most added files): every layout draws the same picture, so none is offered.
  if (source.people.length <= 1 && !hasScreen) {
    return (
      <div className="bg-white px-4 py-4">
        <h3 className={H3}>Layout</h3>
        <p data-testid="edit-layout-single" className="mt-2 text-[12px] leading-snug text-[#4A4E55]">This take has one person and no shared screen, so they fill the frame and every layout would look the same. Layouts and Follow the speaker apply to takes with several people or a shared screen.</p>
      </div>
    );
  }
  return (
    <div className="divide-y divide-[#E3E5E8] bg-white">
      <section className="space-y-2.5 px-4 py-4">
        <h3 className={H3}>Layout</h3>
        <div role="radiogroup" aria-label="Layout" className="grid grid-cols-3 gap-1.5">
          {KINDS.filter((k) => k !== 'screen' || hasScreen || now.kind === 'screen').map((k) => (
            <button key={k} type="button" role="radio" data-layout={k} aria-checked={now.kind === k} title={HINT[k]} onClick={() => apply({ kind: k, focus: k === 'grid' ? undefined : now.focus })}
              className={`flex min-h-[86px] flex-col rounded-[12px] border-[1.5px] px-1.5 pb-1.5 pt-2 text-center ${now.kind === k ? 'border-black bg-[#EAF9A6]' : 'border-[#E3E5E8] hover:border-black'} ${FOCUS}`}>
              <Diagram editor={editor} kind={k} focus={now.focus} />
              <span className="mt-1.5 block text-[11px] font-medium leading-tight">{LAYOUT_LABEL[k]}</span>
            </button>
          ))}
        </div>
        {usesFocus && (
          <label className={LABEL}>{now.kind === 'split' ? 'Who comes first' : now.kind === 'screen' ? 'Whose screen' : 'Who is large'}
            <select aria-label="Who is in focus" value={now.focus ?? ''} onChange={(e) => apply({ kind: now.kind, focus: e.target.value || undefined })} className={`${FIELD} mt-0.5`}>
              <option value="">The first person</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        <div>
          <p className={LABEL}>Applies to</p>
          <div role="radiogroup" aria-label="Applies to" className="mt-1 flex flex-wrap gap-1">
            {scopes.map((s) => <button key={s.id} type="button" role="radio" data-scope={s.id} aria-checked={scope === s.id} title={s.title} onClick={() => setChoice(s.id)} className={`${SEGMENT} border border-[#E3E5E8] !px-2.5 !py-1 !text-[12px]`}>{s.label}</button>)}
          </div>
        </div>
        <p data-testid="edit-layout-now" className="text-[12px] tabular-nums text-[#6B6F76]">
          {scope === 'section' ? `Section ${timecode(section.start)} to ${timecode(section.end)} of the take: ` : 'At the playhead: '}{LAYOUT_LABEL[now.kind]}{now.focus ? `, ${source.people.find((p) => p.id === now.focus)?.name ?? ''}` : ''}. {target.count} section{target.count === 1 ? '' : 's'} in all.
        </p>
      </section>
      <section className="space-y-2.5 px-4 py-4">
        <h3 className={H3}>Follow the speaker</h3>
        <FollowCard editor={editor} />
      </section>
    </div>
  );
}
