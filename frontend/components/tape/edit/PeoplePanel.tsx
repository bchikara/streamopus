'use client';

import { Eye, EyeOff, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { mixOf, setPerson } from '@/lib/edit/doc';
import { FOCUS, LIST_CARD } from '@/components/tape/ui';
import type { Editor } from './editor';
import { PicturePanel } from './picture/PicturePanel';
import { pictureUi, usePictureUi } from './picture/pictureUi';
import { useVoiceLevels, VoiceRow } from './sound/VoiceRow';
import { MixRow, soloUi, useSolo } from './sound/MixRow';
import { RepairRow } from './sound/RepairRow';

/**
 * Everyone in the take: show or hide their picture, mute them, set how loud
 * they are (0 to 200%). Per-person sound is what podcasters reach for first
 * to fix one loud or quiet guest (Riverside's and Descript's track controls).
 * Dragging the volume is heard live and becomes one undo step on release.
 * Picture opens that person's colour, framing and punch-ins (picture/PicturePanel.tsx) in place
 * of the list, the way Riverside opens a speaker's settings from their row.
 * Under the volume: their voice EQ preset and noise gate (sound/VoiceRow.tsx), their Repair (own
 * clean-up strength, de-ess, room echo, mouth clicks; sound/RepairRow.tsx), then their Mix (pan,
 * EQ, compression) and a Solo toggle on the row (sound/MixRow.tsx), as Descript and Riverside put them.
 */

const TOGGLE = `grid h-8 w-8 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;

export function PeoplePanel({ editor }: { editor: Editor }) {
  const { store } = editor;
  const { open } = usePictureUi();
  const setOpen = pictureUi.setOpen;
  const levels = useVoiceLevels(editor.player, editor.playing.playing);
  const solo = useSolo(editor.player);
  if (open && editor.sources.people.some((p) => p.id === open)) return <PicturePanel editor={editor} personId={open} onBack={() => setOpen(null)} />;
  // Everyone in the take and in each added source, once: a person is shown, muted and set by person, in every source they are in.
  const people = editor.sources.people;
  if (people.length === 0) return <p className="p-4 text-[14px] text-[#4A4E55]">Nobody was recorded in this take.</p>;
  return (
    <ul aria-label="People" className={`${LIST_CARD} m-3`}>
      {people.map((p) => {
        const mix = mixOf(store.doc, p.id);
        const hasPicture = Boolean(p.video || p.screen);
        const hasSound = Boolean(p.audio || p.video?.hasAudio);
        const percent = Math.round(mix.volume * 100);
        return (
          <li key={p.id} data-testid="edit-person" className="space-y-2.5 px-3.5 py-3">
            <div className="flex items-center gap-2">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000] text-[13px] font-bold" aria-hidden>{p.name.charAt(0).toUpperCase()}</span>
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{p.name}</span>
              {hasPicture && (
                <button type="button" aria-pressed={mix.hidden} aria-label={`${mix.hidden ? 'Show' : 'Hide'} ${p.name}`} title={mix.hidden ? 'Hidden. Show their picture' : 'Hide their picture'} className={TOGGLE}
                  onClick={() => store.commit(setPerson(store.doc, p.id, { hidden: !mix.hidden }), `${mix.hidden ? 'Showed' : 'Hid'} ${p.name}`)}>
                  {mix.hidden ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
                </button>
              )}
              {hasPicture && (
                <button type="button" aria-label={`${p.name}’s picture: colour, framing, punch-ins`} title="Colour, framing and punch-ins" className={`${TOGGLE} relative`} data-testid="edit-person-picture"
                  onClick={() => setOpen(p.id)}>
                  <SlidersHorizontal size={15} aria-hidden />
                  {(store.doc.people[p.id]?.camera || store.doc.people[p.id]?.screen || store.doc.people[p.id]?.bySource) && <span aria-label="Adjusted" className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-black bg-[#C7F000]" />}
                </button>
              )}
              {hasSound && (
                <button type="button" data-testid="edit-person-solo" aria-pressed={solo.includes(p.id)} aria-label={`Solo ${p.name}`} title={solo.includes(p.id) ? 'Soloed: only they are heard in the preview' : 'Hear only them in the preview (not saved)'}
                  className={`${TOGGLE} text-[12px] font-bold`} onClick={() => soloUi.toggle(p.id)}>S</button>
              )}
              {hasSound && (
                <button type="button" aria-pressed={mix.muted} aria-label={`${mix.muted ? 'Unmute' : 'Mute'} ${p.name}`} title={mix.muted ? 'Muted. Unmute' : 'Mute'} className={TOGGLE}
                  onClick={() => store.commit(setPerson(store.doc, p.id, { muted: !mix.muted }), `${mix.muted ? 'Unmuted' : 'Muted'} ${p.name}`)}>
                  {mix.muted ? <VolumeX size={15} aria-hidden /> : <Volume2 size={15} aria-hidden />}
                </button>
              )}
            </div>
            {hasSound ? (
              <label className={`flex items-center gap-2.5 text-[12px] text-[#4A4E55] ${mix.muted ? 'opacity-50' : ''}`}>
                <span className="w-12 shrink-0">Volume</span>
                <input type="range" min={0} max={200} step={5} value={percent} disabled={mix.muted} aria-label={`${p.name}’s volume`} aria-valuetext={`${percent}%`}
                  onChange={(e) => store.preview(setPerson(store.current(), p.id, { volume: Number(e.target.value) / 100 }))}
                  onPointerUp={() => store.settle(`Changed ${p.name}’s volume`)} onKeyUp={() => store.settle(`Changed ${p.name}’s volume`)} onBlur={() => store.settle(`Changed ${p.name}’s volume`)}
                  onDoubleClick={() => store.commit(setPerson(store.doc, p.id, { volume: 1 }), `Reset ${p.name}’s volume`)}
                  className={`h-1 min-w-0 flex-1 accent-black ${FOCUS}`} />
                <span className="w-10 shrink-0 text-right tabular-nums">{percent}%</span>
              </label>
            ) : <p className="text-[12px] text-[#6B6F76]">No sound was recorded for {p.name}.</p>}
            {hasSound && !mix.muted && <VoiceRow editor={editor} personId={p.id} name={p.name} level={levels[p.id]} />}
            {hasSound && !mix.muted && <RepairRow editor={editor} personId={p.id} name={p.name} />}
            {hasSound && !mix.muted && <MixRow editor={editor} personId={p.id} name={p.name} />}
          </li>
        );
      })}
    </ul>
  );
}
