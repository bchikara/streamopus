'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { Limits, Range, Word } from '@/lib/clips/adjust';
import { DEFAULT_TARGETS, clipMaxSec, type AspectId, type Target } from '@/lib/clips/platformFormats';
import type { FollowInfo } from '@/lib/clips/follow';
import type { ClipCaptionChoice } from '@/lib/clips/clipCaptions';
import type { AudiogramStyle } from '@/lib/clips/audiogram';
import type { ClipExtras } from '@/lib/clips/clipExtras';
import type { ExtrasInfo } from '@/lib/clips/extrasView';

/**
 * One clip in the review sheet: what to play, the words around it, and the
 * person's start, end and crop. Every change is saved by itself a moment
 * later (people lose work to a missed Save button; research need "do not lose
 * edits"), and `flush` makes sure it is saved before the clip is made.
 */

export interface ReviewClip {
  id: string; recordingId: string; title: string; status: string;
  suggested: Range; startSec: number; endSec: number; cropBias: number;
  /** Follow the speaker is wanted (on unless turned off); `follow` in the review says whether the take can. */
  follow: boolean;
  /** Auto-frame faces in the narrow shapes (off unless turned on); useAutoFrame fetches its path. */
  autoFrame?: boolean;
  /** Animated captions burned into every shape: 'off' or a lib/clips/clipCaptions preset. */
  captions?: ClipCaptionChoice;
  /** Hook title, end card, auto-zoom and music (lib/clips/clipExtras); {} when none. */
  extras?: ClipExtras;
  /** How far the render in flight is, 0..1; null when none is running. */
  renderProgress?: number | null;
  adjusted: boolean; renderUpToDate: boolean;
  /** Where it will be posted, and each shape it is made in (lib/clips/platformFormats). */
  targets: Target[];
  formats: Array<{ aspect: AspectId; made: boolean; upToDate: boolean }>;
  /** 'audiogram': a waveform over a background made from the take's sound (AudiogramReview). */
  kind?: 'video' | 'audiogram';
  audiogram?: AudiogramStyle | null;
}
export interface ReviewSource { trackId: string; width: number | null; height: number | null; durationSec: number }
interface ReviewData {
  clip: ReviewClip; source: ReviewSource | null; words: Word[];
  limits: { minSec: number; maxSec: number };
  output: { aspect: string; aspectW: number; aspectH: number };
  follow: FollowInfo;
  /** An audiogram's sound to play under its preview; null for a video clip. */
  audio: { trackId: string | null; levels?: number[] | null; levelsFrom?: number; levelsPerSec?: number } | null;
  /** Brand kit, sounds, loudness and marks for the extras panel; null for an audiogram. */
  extras: ExtrasInfo | null;
  /** The workspace brand kit's accent for the captions' spoken word (lib/clips/clipCaptions brandedPreset). */
  captionAccent?: string | null;
}
type Reply = { success?: boolean; message?: string; clip?: ReviewClip; kept?: 'all' | 'start' | 'best' };
type Patch = { startSec?: number; endSec?: number; cropBias?: number; follow?: boolean; autoFrame?: boolean; captions?: ClipCaptionChoice; extras?: ClipExtras };
export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const SAVE_DELAY_MS = 450;

export function useClipReview(clipId: string, onClip?: (clip: ReviewClip) => void) {
  const [data, setData] = useState<ReviewData | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const retry = useCallback(() => setRound((n) => n + 1), []);
  const [range, setRangeState] = useState<Range>({ startSec: 0, endSec: 0 });
  const [bias, setBiasState] = useState(0.5);
  const [follow, setFollowState] = useState(true);
  const [autoFrame, setAutoFrameState] = useState(false);
  const [captions, setCaptionsState] = useState<ClipCaptionChoice>('off');
  const [extras, setExtrasState] = useState<ClipExtras>({});
  const [save, setSave] = useState<SaveState>('idle');
  const [problem, setProblem] = useState('');
  const pending = useRef<Patch | null>(null);
  const inflight = useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = useRef(0);
  const onClipRef = useRef(onClip);
  onClipRef.current = onClip;

  const accept = useCallback((clip: ReviewClip) => {
    setData((d) => (d ? { ...d, clip } : d));
    onClipRef.current?.(clip);
  }, []);

  const send = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    const patch = pending.current;
    if (!patch) return inflight.current;
    pending.current = null;
    inflight.current = inflight.current.then(async () => {
      const r = (await api.patch(`/api/clips/${clipId}/adjust`, patch)) as Reply;
      if (r.success && r.clip) {
        accept(r.clip);
        setProblem('');
        setSave(pending.current ? 'saving' : 'saved');
        return true;
      }
      setProblem(r.message ?? 'Could not save this change.');
      setSave('error');
      return false;
    });
    return inflight.current;
  }, [clipId, accept]);

  const queue = useCallback((patch: Patch) => {
    pending.current = { ...pending.current, ...patch };
    setSave('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void send(); }, SAVE_DELAY_MS);
  }, [send]);

  useEffect(() => {
    let live = true;
    setData(null); setFailed(false); setSave('idle'); setProblem('');
    void api.get(`/api/clips/${clipId}/review`).then((r) => {
      if (!live) return;
      const body = r as Partial<ReviewData> & { success?: boolean };
      if (!body.success || !body.clip || !body.limits || !body.output) { setFailed(true); return; }
      const follow: FollowInfo = body.follow ?? { from: 'none', people: 0, available: false, keys: {} };
      setData({ clip: body.clip, source: body.source ?? null, words: body.words ?? [], limits: body.limits, output: body.output, follow, audio: body.audio ?? null, extras: body.extras ?? null, captionAccent: body.captionAccent ?? null });
      setRangeState({ startSec: body.clip.startSec, endSec: body.clip.endSec });
      setBiasState(body.clip.cropBias);
      setFollowState(body.clip.follow !== false);
      setAutoFrameState(body.clip.autoFrame === true);
      setCaptionsState(body.clip.captions ?? 'off');
      setExtrasState(body.clip.extras ?? {});
    });
    // Leaving the clip (next card, closing the sheet) must not drop a change still waiting to be saved.
    return () => { live = false; void send(); };
  }, [clipId, send, round]);

  const setRange = useCallback((next: Range) => { setRangeState(next); queue({ startSec: next.startSec, endSec: next.endSec }); }, [queue]);
  const setBias = useCallback((next: number) => { setBiasState(next); queue({ cropBias: next }); }, [queue]);
  const setFollow = useCallback((next: boolean) => { setFollowState(next); queue({ follow: next }); }, [queue]);
  const setAutoFrame = useCallback((next: boolean) => { setAutoFrameState(next); queue({ autoFrame: next }); }, [queue]);
  const setCaptions = useCallback((next: ClipCaptionChoice) => { setCaptionsState(next); queue({ captions: next }); }, [queue]);
  const setExtras = useCallback((next: ClipExtras) => { setExtrasState(next); queue({ extras: next }); }, [queue]);

  /** Back to the suggested start and end, crop to the centre. */
  const reset = useCallback(async () => {
    window.clearTimeout(timer.current);
    pending.current = null;
    setSave('saving');
    await inflight.current;
    const r = (await api.delete(`/api/clips/${clipId}/adjust`)) as Reply;
    if (r.success && r.clip) {
      accept(r.clip);
      setRangeState({ startSec: r.clip.startSec, endSec: r.clip.endSec });
      setBiasState(r.clip.cropBias);
      setFollowState(r.clip.follow !== false);
      setAutoFrameState(r.clip.autoFrame === true);
      setProblem(''); setSave('saved');
    } else { setProblem(r.message ?? 'Could not reset this clip.'); setSave('error'); }
  }, [clipId, accept]);

  /** New platforms: saved at once (a choice, not a drag), after any change still waiting. */
  const setTargets = useCallback(async (targets: Target[]) => {
    setData((d) => (d ? { ...d, clip: { ...d.clip, targets } } : d));
    await send();
    setSave('saving');
    const r = (await api.patch(`/api/clips/${clipId}/formats`, { targets })) as Reply;
    if (r.success && r.clip) { accept(r.clip); setProblem(''); setSave('saved'); }
    else { setProblem(r.message ?? 'Could not save the formats.'); setSave('error'); }
  }, [clipId, accept, send]);

  /** Trim to fit the tightest chosen platform. Returns which part was kept, or null when it failed. */
  const trimToFit = useCallback(async (): Promise<Reply['kept'] | null> => {
    if (!(await send())) return null;
    setSave('saving');
    const r = (await api.post(`/api/clips/${clipId}/fit`, {})) as Reply;
    if (r.success && r.clip) {
      accept(r.clip);
      setRangeState({ startSec: r.clip.startSec, endSec: r.clip.endSec });
      setProblem(''); setSave('saved');
      return r.kept ?? 'all';
    }
    setProblem(r.message ?? 'Could not trim this clip.'); setSave('error');
    return null;
  }, [clipId, accept, send]);

  // The longest clip follows the platforms chosen (10 min for YouTube, TikTok, LinkedIn; else 3), as the server judges it.
  const targets = data?.clip.targets?.length ? data.clip.targets : [...DEFAULT_TARGETS];
  const limits: Limits = { minSec: data?.limits.minSec ?? 3, maxSec: data ? clipMaxSec(targets) : 180, takeSec: data?.source?.durationSec ?? 0 };
  return { data, failed, retry, accept, range, bias, follow, autoFrame, captions, extras, setExtras, save, problem, limits, setRange, setBias, setFollow, setAutoFrame, setCaptions, reset, flush: send, setTargets, trimToFit };
}
