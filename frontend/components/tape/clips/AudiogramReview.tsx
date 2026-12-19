'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { api } from '@/lib/api';
import { DEFAULT_AUDIOGRAM, type AudiogramAspect, type AudiogramStyle } from '@/lib/clips/audiogram';
import { ASPECTS, DEFAULT_TARGETS, safeZoneFor } from '@/lib/clips/platformFormats';
import { brandedPreset, captionPreset, clipCaptionCues } from '@/lib/clips/clipCaptions';
import { lengthOf } from '@/lib/clips/adjust';
import { AudiogramPreview, type AudiogramLevels, type AudiogramPreviewHandle } from './AudiogramPreview';
import { AudiogramControls, type AudiogramChoices } from './AudiogramControls';
import { ClipTrim, ClipWords } from './ClipTrim';
import { CaptionsRow, type ClipCaptionView } from './ClipCaptions';
import type { ReviewClip, useClipReview } from './useClipReview';
import { FOCUS, SEGMENT, SEGMENTED } from '../ui';

/**
 * Review an audiogram before it is made: the drawn preview with the take's
 * sound, the same start/end words and steps as a clip (ClipTrim), the clip's
 * animated captions, and its look (AudiogramControls).
 *
 * Pattern: Headliner / Descript audiograms (live preview beside the style
 * panel, switch the shape on the preview), Riverside Magic Audiograms (made in
 * one press from a clip with the brand's look, tweaked after). Everything is
 * in place in the moments list, never a modal; progress and the files live on
 * the moment's row like any clip. Changes save by themselves.
 */

type Review = ReturnType<typeof useClipReview>;
type Save = 'idle' | 'saving' | 'saved' | 'error';
const SAVE_DELAY_MS = 450;

/** The look, saved a moment after each change; `flush` before the audiogram is made. */
function useAudiogramStyle(clipId: string, initial: AudiogramStyle, onClip: (clip: ReviewClip) => void) {
  const [style, setStyle] = useState<AudiogramStyle>(initial);
  const [save, setSave] = useState<Save>('idle');
  const [problem, setProblem] = useState('');
  const pending = useRef<AudiogramStyle | null>(null);
  const inflight = useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = useRef(0);
  const onClipRef = useRef(onClip);
  onClipRef.current = onClip;
  const send = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return inflight.current;
    pending.current = null;
    inflight.current = inflight.current.then(async () => {
      const r = (await api.patch(`/api/clips/${clipId}/audiogram`, { style: next })) as { success?: boolean; message?: string; clip?: ReviewClip };
      if (r.success && r.clip) { onClipRef.current(r.clip); setProblem(''); setSave(pending.current ? 'saving' : 'saved'); return true; }
      setProblem(r.message ?? 'Could not save this change.'); setSave('error');
      return false;
    });
    return inflight.current;
  }, [clipId]);
  useEffect(() => () => { void send(); }, [send]);
  const change = useCallback((patch: Partial<AudiogramStyle>) => {
    setStyle((s) => {
      const next = { ...s, ...patch };
      pending.current = next;
      return next;
    });
    setSave('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void send(); }, SAVE_DELAY_MS);
  }, [send]);
  return { style, change, save, problem, flush: send };
}

function useChoices(recordingId: string): AudiogramChoices {
  const [choices, setChoices] = useState<AudiogramChoices>({ brand: null, cover: null });
  useEffect(() => {
    let live = true;
    void api.get(`/api/clips/audiogram/options?recordingId=${recordingId}`).then((r) => {
      const body = r as { success?: boolean } & Partial<AudiogramChoices>;
      if (live && body.success) setChoices({ brand: body.brand ?? null, cover: body.cover ?? null });
    });
    return () => { live = false; };
  }, [recordingId]);
  return choices;
}

function ShapePicker({ shapes, shown, onShown }: { shapes: AudiogramAspect[]; shown: AudiogramAspect; onShown: (a: AudiogramAspect) => void }) {
  if (shapes.length < 2) return null;
  return (
    <div role="group" aria-label="Shape shown" className={`${SEGMENTED} mx-auto w-fit`}>
      {shapes.map((a) => <button key={a} type="button" aria-pressed={a === shown} onClick={() => onShown(a)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{a}</button>)}
    </div>
  );
}

interface Props { r: Review; flushRef: MutableRefObject<(() => Promise<boolean>) | null>; keyRef: MutableRefObject<AudiogramPreviewHandle | null>; folded: boolean }

export function AudiogramReview({ r, flushRef, keyRef, folded }: Props) {
  const data = r.data!;
  const { clip, words } = data;
  const look = useAudiogramStyle(clip.id, clip.audiogram ?? DEFAULT_AUDIOGRAM, r.accept);
  const choices = useChoices(clip.recordingId);
  const [picked, setPicked] = useState<AudiogramAspect | null>(null);
  const [now, setNow] = useState(r.range.startSec);
  const [unfolded, setUnfolded] = useState(false);
  flushRef.current = async () => (await look.flush()) && (await r.flush());
  const locked = clip.status === 'rendering';
  const shown = picked && look.style.formats.includes(picked) ? picked : look.style.formats[0] ?? '9:16';
  const captions = useMemo((): ClipCaptionView | null => {
    const preset = captionPreset(r.captions);
    if (!preset) return null;
    const { cues, layout } = clipCaptionCues(words, r.range, shown, ASPECTS[shown], safeZoneFor([...DEFAULT_TARGETS], shown));
    return { preset: brandedPreset(preset, data.captionAccent), cues, layout };
  }, [r.captions, r.range, words, shown, data.captionAccent]);
  const levels: AudiogramLevels | null = data.audio ? { levels: data.audio.levels ?? null, levelsFrom: data.audio.levelsFrom ?? 0, levelsPerSec: data.audio.levelsPerSec ?? 20 } : null;
  const saving = look.save === 'saving' || r.save === 'saving';
  const error = look.save === 'error' ? look.problem : r.save === 'error' ? r.problem : '';

  return (
    <div className="space-y-3" data-testid="audiogram-review">
      <ShapePicker shapes={look.style.formats} shown={shown} onShown={setPicked} />
      <AudiogramPreview ref={keyRef} style={look.style} aspect={shown} range={r.range} trackId={data.audio?.trackId ?? null} levels={levels} captions={captions} onTime={setNow} />
      <ClipWords words={words} range={r.range} limits={r.limits} now={now} locked={locked} onRange={r.setRange} onSeek={(sec) => keyRef.current?.playFrom(sec)} />
      {folded && (
        <button type="button" aria-expanded={unfolded} onClick={() => setUnfolded((u) => !u)} className={`rounded px-1 text-[14px] font-medium underline underline-offset-4 ${FOCUS}`}>
          {unfolded ? 'Hide the controls' : 'Change the look, start or end'}
        </button>
      )}
      {(!folded || unfolded) && (
        <>
          <ClipTrim words={words} range={r.range} limits={r.limits} locked={locked} onRange={r.setRange} suggested={clip.suggested} onReset={() => { void r.reset(); }} canReset={r.range.startSec !== clip.suggested.startSec || r.range.endSec !== clip.suggested.endSec} />
          <CaptionsRow value={r.captions} locked={locked} phrases={captions ? captions.cues.length : 1} onChange={r.setCaptions} />
          <AudiogramControls style={look.style} locked={locked} choices={choices} shown={shown} onShown={setPicked} onChange={look.change} />
        </>
      )}
      <p className="text-[13px]" role="status" data-testid="clip-save">
        {error ? <span className="text-[#C42A14]">{error}</span>
          : locked ? <span className="text-[#4A4E55]">Being made now{typeof clip.renderProgress === 'number' ? ` (${Math.round(clip.renderProgress * 100)}%)` : ''}. You can change it once that finishes.</span>
          : <span className="text-[#6B6F76]">{saving ? 'Saving…' : look.save === 'saved' || r.save === 'saved' ? 'Saved' : `${Math.round(lengthOf(r.range))} sec. Made as ${look.style.formats.join(', ')}.`}</span>}
      </p>
    </div>
  );
}
