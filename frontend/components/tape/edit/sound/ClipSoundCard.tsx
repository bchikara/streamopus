'use client';

import { useEffect, useState } from 'react';
import { Link2, Unlink, Volume2, VolumeX } from 'lucide-react';
import { spans, type EditClip } from '@/lib/edit/doc';
import { detachable, detachedRowOf, setClipFade, setClipVolume } from '@/lib/edit/clipAudio';
import { fittedFades, levelDb, MAX_CLIP_FADE_SEC } from '@/lib/edit/clipGain';
import { BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { detachClipSound, reattachClipSound } from './clipOps';
import { change, pickSound } from './ops';
import { ClipVolumePoints } from './VolumePoints';
import { SoundAcross } from '../transitions/SoundAcross';

/**
 * The selected clip's own sound, at the top of the Sound panel (Clipchamp's Audio tab for a
 * selected video: volume, fades, Detach audio; CapCut's Basic audio tab). Volume is 0-200% like a
 * person's and an added sound's, shown in dB too because editors talk in dB (Premiere's clip
 * volume, iMovie's percentage with a dB readout). Fades can also be dragged on the clip's top
 * corners in the timeline. Detach makes the sound its own row (the clip plays its picture only);
 * the row says where it came from and puts it back in one click, which iMovie's users miss most
 * (iMovie's only way back is undo).
 */

const LABEL = 'block text-[12px] font-medium text-[#4A4E55]';
const FIELD = `mt-0.5 w-full rounded-[10px] border-[1.5px] border-black bg-white px-2.5 py-1.5 text-[13px] tabular-nums outline-none focus-visible:shadow-[0_0_0_3px_#C7F000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-black`;

/** "100% (0 dB)", "50% (-6.0 dB)", "Silent". */
export function volumeText(v: number): string {
  if (v <= 0) return 'Silent';
  const db = levelDb(v);
  return `${Math.round(v * 100)}% (${Math.abs(db) < 0.05 ? '0' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`} dB)`;
}

function Fade({ label, value, max, onSet, testId }: { label: string; value: number; max: number; onSet: (v: number) => void; testId: string }) {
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

export function ClipSoundCard({ editor, clip }: { editor: Editor; clip: EditClip }) {
  const { store } = editor;
  const doc = store.doc;
  const n = doc.clips.indexOf(clip) + 1;
  const length = clip.end - clip.start;
  const volume = clip.audio?.volume ?? 1;
  const fades = fittedFades(clip.audio, length);
  const detached = clip.audio?.detached === true;
  const row = detachedRowOf(doc, clip.id);
  const pct = Math.round(volume * 100);
  const live = (v: number) => { const next = setClipVolume(store.base(), clip.id, v / 100); if (next) store.preview(next); };
  const land = () => store.settle(`Volume of clip ${n}`);
  return (
    <section aria-label={`Sound of clip ${n}`} data-testid="edit-clip-sound" data-detached={detached} className="space-y-3 rounded-[16px] border-[1.5px] border-black bg-white px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[14px] font-semibold">Sound of clip {n}</h3>
        {!detached && <span data-testid="edit-clip-volume" className="text-[12px] tabular-nums text-[#4A4E55]">{volumeText(volume)}</span>}
      </div>
      {detached ? (
        <div className="space-y-2">
          <p data-testid="edit-clip-detached" className="text-[13px] leading-snug text-[#4A4E55]">{row ? 'Its sound is its own row under the clips: move it, trim it or delete it. The picture plays silent.' : 'Its sound was detached and the row deleted, so the picture plays silent.'}</p>
          <div className="flex flex-wrap gap-1.5">
            {row && <button type="button" onClick={() => pickSound(editor, row.id, true)} className={BTN_SECONDARY}>Show the sound</button>}
            <button type="button" data-testid="edit-clip-reattach" onClick={() => reattachClipSound(editor, clip.id)} className={BTN_SECONDARY}><Link2 size={14} aria-hidden /> Put the sound back</button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <button type="button" aria-pressed={volume === 0} aria-label={volume === 0 ? `Unmute clip ${n}` : `Mute clip ${n}`} title={volume === 0 ? 'Unmute' : 'Mute'}
              onClick={() => change(editor, setClipVolume(doc, clip.id, volume === 0 ? 1 : 0), volume === 0 ? `Unmuted clip ${n}` : `Muted clip ${n}`)}
              className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border-[1.5px] border-black ${volume === 0 ? 'bg-black text-white' : 'bg-white hover:bg-[#F6F7F8]'} ${FOCUS}`}>
              {volume === 0 ? <VolumeX size={14} aria-hidden /> : <Volume2 size={14} aria-hidden />}
            </button>
            <input type="range" min={0} max={200} step={1} value={pct} data-testid="edit-clip-volume-slider" aria-label={`Volume of clip ${n}`} aria-valuetext={volumeText(volume)}
              onChange={(e) => live(Number(e.target.value))} onPointerUp={land} onKeyUp={land} onBlur={land} className={`h-1 flex-1 accent-black ${FOCUS}`} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Fade label="Fade in (s)" testId="edit-clip-fadein" value={fades.fadeIn} max={Math.min(MAX_CLIP_FADE_SEC, length)} onSet={(v) => change(editor, setClipFade(doc, clip.id, 'in', v), `Fade in of clip ${n}`)} />
            <Fade label="Fade out (s)" testId="edit-clip-fadeout" value={fades.fadeOut} max={Math.min(MAX_CLIP_FADE_SEC, length)} onSet={(v) => change(editor, setClipFade(doc, clip.id, 'out', v), `Fade out of clip ${n}`)} />
          </div>
          <ClipVolumePoints editor={editor} clip={clip} n={n} />
          <button type="button" data-testid="edit-clip-detach" disabled={!detachable(clip)} onClick={() => detachClipSound(editor, clip.id)} title={detachable(clip) ? "Make this clip's sound its own row, to move it, trim it or keep it over other pictures" : 'Set this clip back to normal speed to detach its sound (a sped-up, reversed or frozen clip has no sound of its own to move yet)'} className={`${BTN_SECONDARY} disabled:opacity-50`}><Unlink size={14} aria-hidden /> Detach sound</button>
        </>
      )}
      {n > 1 && <SoundAcross editor={editor} clip={clip.id} at={spans(doc)[n - 1]?.from ?? 0} title={`Sound across the cut into clip ${n}`} />}
    </section>
  );
}
