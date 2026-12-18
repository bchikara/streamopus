'use client';

import { useEffect, useState } from 'react';
import { Copy, Link2, Repeat, Scissors, Trash2, Volume2, VolumeX } from 'lucide-react';
import { SOURCE_STRIDE, type EditSound } from '@/lib/edit/doc';
import { isTakeSound } from '@/lib/edit/clipAudio';
import { isMuted, isParked, kindOfSound, MAX_FADE_SEC, moveSound, setAnchored, setDuck, setFade, setMuted, setVolume, soundLength } from '@/lib/edit/sounds';
import { timecode } from '@/lib/edit/timeline';
import { CHECKBOX, FOCUS } from '@/components/tape/ui';
import { setReplace } from '@/lib/edit/voiceover';
import type { Editor } from '../editor';
import { change, deleteSound, duplicateSound, fileLength, loopToFill, splitSoundAtPlayhead } from './ops';
import { reattachClipSound } from './clipOps';
import { SoundVolumePoints } from './VolumePoints';
import { DuckDepth } from './MixRow';

/**
 * Settings of the selected sound, in the order people reach for them in
 * Descript's and CapCut's audio inspectors: volume and mute, "lower under
 * speech" (Descript's ducking switch), fades, where it starts, then the
 * timeline actions. Dragging the volume plays live and lands as one undo step.
 */

const SMALL = `inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;
const LABEL = 'block text-[12px] font-medium text-[#4A4E55]';
const FIELD = `mt-0.5 w-full rounded-[10px] border-[1.5px] border-black bg-white px-2.5 py-1.5 text-[13px] tabular-nums outline-none focus-visible:shadow-[0_0_0_3px_#C7F000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-black`;

/** A seconds field that applies what is typed when it is left or Enter is pressed. */
function Seconds({ label, value, max, onSet, testId }: { label: string; value: number; max: number; onSet: (v: number) => void; testId: string }) {
  const shown = (Math.round(value * 100) / 100).toString();
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const done = () => { const v = Number(text); if (text !== '' && Number.isFinite(v) && Math.abs(v - value) > 0.004) onSet(Math.min(max, Math.max(0, v))); else setText(shown); };
  return (
    <label className={LABEL}>{label}
      <input type="number" data-testid={testId} step={0.1} min={0} max={max} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); }} className={FIELD} />
    </label>
  );
}

function VolumeRow({ editor, sound }: { editor: Editor; sound: EditSound }) {
  const { store } = editor;
  const muted = isMuted(sound);
  const pct = Math.round((muted ? sound.unmuteTo ?? 0 : sound.volume) * 100);
  const live = (v: number) => { const next = setVolume(store.base(), sound.id, v / 100); if (next) store.preview(next); };
  const land = () => store.settle(`Volume of ${sound.name}`);
  return (
    <div>
      <div className="flex items-center justify-between"><span className={LABEL}>Volume</span><span data-testid="edit-sound-volume" className="text-[12px] tabular-nums text-[#4A4E55]">{muted ? 'Muted' : `${pct}%`}</span></div>
      <div className="mt-1 flex items-center gap-2">
        <button type="button" aria-pressed={muted} aria-label={muted ? `Unmute ${sound.name}` : `Mute ${sound.name}`} title={muted ? 'Unmute' : 'Mute'}
          onClick={() => change(editor, setMuted(store.doc, sound.id, !muted), muted ? `Unmuted ${sound.name}` : `Muted ${sound.name}`)}
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border-[1.5px] border-black ${muted ? 'bg-black text-white' : 'bg-white hover:bg-[#F6F7F8]'} ${FOCUS}`}>
          {muted ? <VolumeX size={14} aria-hidden /> : <Volume2 size={14} aria-hidden />}
        </button>
        <input type="range" min={0} max={200} step={1} value={pct} aria-label={`Volume of ${sound.name}`} aria-valuetext={`${pct}%`}
          onChange={(e) => live(Number(e.target.value))} onPointerUp={land} onKeyUp={land} onBlur={land} className={`h-1 flex-1 accent-black ${FOCUS}`} />
      </div>
    </div>
  );
}

function Moment({ editor, sound }: { editor: Editor; sound: EditSound }) {
  const { store } = editor;
  const anchored = sound.anchor !== undefined;
  return (
    <div className="space-y-1.5">
      <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" data-testid="edit-sound-anchor" className={`${CHECKBOX} mt-0.5`} checked={anchored} onChange={(e) => change(editor, setAnchored(store.doc, sound.id, e.target.checked), e.target.checked ? `Kept ${sound.name} with its moment` : `Freed ${sound.name} from its moment`)} />
        <span>Keep with this moment<span className="block text-[12px] text-[#6B6F76]">{isTakeSound(sound) ? (anchored ? 'It moves with this picture when you cut earlier, so it stays in sync; if this picture is cut it stays where it is.' : 'It stays at this time in the edit when you cut.') : anchored ? 'It moves with what is said here when you cut earlier, and goes quiet if this part is cut.' : 'It stays at this time in the edit when you cut (right for music).'}</span></span>
      </label>
      {isParked(store.doc, sound) && <p role="status" data-testid="edit-sound-parked" className="rounded-[8px] bg-[#F1F2F4] p-2 text-[12px] leading-snug">Silent: the moment it was kept with was cut. Bring the cut back, or untick to place it again.</p>}
    </div>
  );
}

const KIND_LABEL = { music: 'Music', effect: 'Effect', voice: 'Voiceover' } as const;

/** A voiceover is speech (music lowers under it); it can also mute what the people say while it plays. */
function VoiceRow({ editor, sound }: { editor: Editor; sound: EditSound }) {
  const on = sound.replace === true;
  const flip = (next: boolean) => change(editor, setReplace(editor.store.doc, sound.id, next), next ? `${sound.name} replaces the people` : `${sound.name} plays over the people`);
  return (
    <label className="flex items-start gap-2 text-[13px]">
      <input type="checkbox" data-testid="edit-sound-replace" className={`${CHECKBOX} mt-0.5`} checked={on} onChange={(e) => flip(e.target.checked)} />
      <span>Mute the people under it<span className="block text-[12px] text-[#6B6F76]">{on ? 'What the people say is silent while it plays; move or delete it and their sound comes back.' : 'Plays over what the people say. Music set to lower under speech also lowers under it.'}</span></span>
    </label>
  );
}

export function SoundInspector({ editor, sound }: { editor: Editor; sound: EditSound }) {
  const { store, player } = editor;
  const doc = store.doc;
  const length = soundLength(sound);
  const file = fileLength(sound, editor);
  const take = isTakeSound(sound);
  // Its clip, or a piece of it split since, is still in the edit and silent.
  const fromClip = take && doc.clips.some((c) => c.audio?.detached && (c.id === sound.clip || (c.start >= sound.start - 0.0005 && c.end <= sound.end + 0.0005)));
  return (
    <section aria-label={`${sound.name} settings`} data-testid="edit-sound-inspector" className="space-y-3 border-t border-[#E3E5E8] p-3">
      <div>
        <h3 className="truncate text-[14px] font-semibold">{sound.name}</h3>
        <p data-testid="edit-sound-times" className="text-[12px] tabular-nums text-[#6B6F76]">{timecode(sound.at, true)} to {timecode(sound.at + length, true)} in the edit. {take ? <>The {sound.start >= SOURCE_STRIDE ? 'added file' : 'take'}&apos;s own sound from {timecode(sound.start % SOURCE_STRIDE)} to {timecode(sound.end % SOURCE_STRIDE)}, everyone in it at their own volume.</> : <>Plays {timecode(sound.start)} to {timecode(sound.end)} of its {timecode(file)} file. {KIND_LABEL[kindOfSound(sound)]}.</>}</p>
      </div>
      <VolumeRow editor={editor} sound={sound} />
      <SoundVolumePoints editor={editor} sound={sound} length={soundLength(sound)} />
      {take ? null : sound.kind === 'voice' ? <VoiceRow editor={editor} sound={sound} /> : <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" data-testid="edit-sound-duck" className={`${CHECKBOX} mt-0.5`} checked={sound.duck === true} onChange={(e) => change(editor, setDuck(doc, sound.id, e.target.checked), e.target.checked ? `Lowered ${sound.name} under speech` : `Stopped lowering ${sound.name}`)} />
        <span>Lower under speech<span className="block text-[12px] text-[#6B6F76]">Turns it down while anyone talks, back up in the pauses.</span></span>
      </label>}
      {!take && sound.kind !== 'voice' && sound.duck === true && <DuckDepth editor={editor} />}
      <div className="grid grid-cols-3 gap-2">
        <Seconds label="Fade in (s)" testId="edit-sound-fadein" value={sound.fadeIn ?? 0} max={Math.min(MAX_FADE_SEC, length)} onSet={(v) => change(editor, setFade(doc, sound.id, 'in', v), `Fade in of ${sound.name}`)} />
        <Seconds label="Fade out (s)" testId="edit-sound-fadeout" value={sound.fadeOut ?? 0} max={Math.min(MAX_FADE_SEC, length)} onSet={(v) => change(editor, setFade(doc, sound.id, 'out', v), `Fade out of ${sound.name}`)} />
        <Seconds label="Starts at (s)" testId="edit-sound-at" value={sound.at} max={player.length} onSet={(v) => change(editor, moveSound(doc, sound.id, v), `Moved ${sound.name}`)} />
      </div>
      <Moment editor={editor} sound={sound} />
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => change(editor, moveSound(doc, sound.id, player.time), `Moved ${sound.name} to the playhead`)} className={SMALL}>Start at the playhead</button>
        {take && <button type="button" data-testid="edit-sound-reattach" disabled={!fromClip} onClick={() => reattachClipSound(editor, sound.id)} title={fromClip ? 'Put this sound back on the clip it came from' : 'The clip it came from was removed'} className={SMALL}><Link2 size={13} aria-hidden /> Put back on its clip</button>}
        {!take && <button type="button" onClick={() => loopToFill(editor, sound.id)} title="Repeat it back to back up to the playhead, or to the end" className={SMALL}><Repeat size={13} aria-hidden /> Loop to fill</button>}
        <button type="button" onClick={() => { if (!splitSoundAtPlayhead(editor, sound.id)) store.say('Put the playhead inside the sound to split it.'); }} className={SMALL}><Scissors size={13} aria-hidden /> Split</button>
        <button type="button" onClick={() => duplicateSound(editor, sound.id)} className={SMALL}><Copy size={13} aria-hidden /> Duplicate</button>
        <button type="button" onClick={() => deleteSound(editor, sound.id)} className={SMALL}><Trash2 size={13} aria-hidden /> Delete</button>
      </div>
    </section>
  );
}
