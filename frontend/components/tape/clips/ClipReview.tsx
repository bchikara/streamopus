'use client';

import { forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { MusicNotice } from '../music/MusicNotice';
import { LoadError } from '@/lib/net/loadError';
import { isReachable } from '@/lib/net/reachability';
import { LoadFailed } from '../states/LoadFailed';
import { Bone } from '../states/Skeleton';
import { api } from '@/lib/api';
import { FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { ClipPlayer, type ClipPlayerHandle } from './ClipPlayer';
import { ClipTrim, ClipWords } from './ClipTrim';
import { useClipReview, type ReviewClip } from './useClipReview';
import { lengthOf, setEdgeAt, type Edge } from '@/lib/clips/adjust';
import { ASPECTS, DEFAULT_TARGETS, FOLLOW_ASPECTS, aspectsOf, safeZoneFor, type AspectId } from '@/lib/clips/platformFormats';
import { movesWithin, type FollowInfo } from '@/lib/clips/follow';
import { autoFrameNote, type AutoFrameInfo } from '@/lib/clips/autoFrame';
import { useAutoFrame } from './useAutoFrame';
import { Switch } from '../settings/parts';
import { LengthNote, PlatformPicker } from './ClipFormats';
import { CaptionsRow, type ClipCaptionView } from './ClipCaptions';
import { brandedPreset, captionPreset, clipCaptionCues } from '@/lib/clips/clipCaptions';
import { AudiogramReview } from './AudiogramReview';
import { ClipExtrasPanel } from './ClipExtras';
import { extrasView } from '@/lib/clips/extrasView';
import type { AudiogramPreviewHandle } from './AudiogramPreview';

/**
 * Watch a suggested clip and fix it before it is made: play it in place, move
 * the start and end, place the crop. Nothing is rendered until Keep.
 *
 * Reference: Opus Clip's review (preview, transcript trim, crop window),
 * Riverside Magic Clips (crop tab, timeline edges) and Submagic (preview with
 * the transcript beside it). What users ask for, and where it is answered:
 * judge before rendering (the player), whole sentences (ClipTrim), a preview
 * that matches the file (ClipPlayer), one crop for the whole take ("Use for
 * every moment"), and no lost edits (useClipReview saves each change).
 *
 * Platforms are chosen per clip (ClipFormats, Opus Clip / Riverside Magic
 * Clips): the preview switches between the shapes they need, with a safe-zone
 * guide on vertical ones, and Keep makes one file per shape.
 *
 * Follow the speaker (Riverside Magic Clips' and OpusClip's active-speaker
 * reframe for vertical clips): one switch above the crop, on by default when
 * the take shows more than one person; while it is on the crop moves by
 * itself in the preview and the fixed crop controls step aside.
 *
 * Auto-frame faces (openshorts-style face-tracked 9:16 crops, OpusClip ReframeAnything): one
 * switch, off by default; while on, the preview plays the server's face-tracked path (both axes)
 * and the other crop controls step aside. No face found: Follow the speaker or the fixed crop stays.
 *
 * Captions (Submagic / Opus Clip animated captions): one row of styles; the
 * preview draws the chosen one over the player from the same rules the file
 * is burned with, and a change marks made files out of date (Cut it again).
 *
 * Extras (ClipExtras: hook title, end card, auto-zoom, music, presets) are
 * previewed over the same player (ClipExtrasOverlay); the made file is the
 * authority.
 */

export interface ClipReviewHandle {
  /** Saves anything still waiting. False when the last change was refused. */
  flush: () => Promise<boolean>;
  /** Space, I and O. True when the key was used. */
  key: (e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }) => boolean;
}

interface Props {
  clipId: string; onClip?: (clip: ReviewClip) => void;
  /** Other clips of the same take, for "Use for every moment". */
  others?: number;
  /** In a narrow sheet: show the player and the words, and fold the controls behind one button. */
  folded?: boolean;
}

const PLACES: Array<{ label: string; at: number }> = [{ label: 'Left', at: 0 }, { label: 'Centre', at: 0.5 }, { label: 'Right', at: 1 }];

/** Where the crop sits: three quick places, and one press to use it for the whole take. */
function CropRow({ label, bias, locked, note, canSpread, onBias, onSpread }: { label: string; bias: number; locked: boolean; note: string; canSpread: boolean; onBias: (at: number) => void; onSpread: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[13px] text-[#4A4E55]">Crop for {label}</span>
      <div role="group" aria-label={`Crop for ${label}`} className={SEGMENTED}>
        {PLACES.map((p) => (
          <button key={p.label} type="button" disabled={locked} aria-pressed={bias === p.at} onClick={() => onBias(p.at)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{p.label}</button>
        ))}
      </div>
      {canSpread && <button type="button" disabled={locked} onClick={onSpread} className={`rounded px-1 text-[13px] font-medium underline underline-offset-4 ${FOCUS}`}>Use for every moment in this take</button>}
      <span className="w-full text-[12px] text-[#6B6F76]" role="status">{note || 'Or drag the frame on the picture.'}</span>
    </div>
  );
}

/** Follow the speaker: one switch and a line on what it does here. */
function FollowRow({ info, on, locked, moves, onFollow }: { info: FollowInfo; on: boolean; locked: boolean; moves: boolean; onFollow: (next: boolean) => void }) {
  const what = info.from === 'speakers' ? 'The crop moves to whoever is talking.' : 'The crop keeps the people in frame as they move.';
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="clip-follow">
      <Switch label="Follow the speaker" on={on} onChange={(next) => { if (!locked) onFollow(next); }} />
      <span className="text-[14px] font-medium">Follow the speaker</span>
      <span className="w-full text-[12px] text-[#6B6F76]" role="status">
        {!on ? 'Off: one fixed crop for the whole clip.' : moves ? what : `${what} Nobody else talks in this part, so it holds still.`}
      </span>
    </div>
  );
}

/** Auto-frame faces: one switch and a line on what it does here. */
function AutoFrameRow({ on, locked, note, onChange }: { on: boolean; locked: boolean; note: string; onChange: (next: boolean) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="clip-auto-frame">
      <Switch label="Auto-frame faces" on={on} onChange={(next) => { if (!locked) onChange(next); }} />
      <span className="text-[14px] font-medium">Auto-frame faces</span>
      <span className="w-full text-[12px] text-[#6B6F76]" role="status" data-testid="clip-auto-frame-note">{note}</span>
    </div>
  );
}

/** The face-tracked keys of the shape shown, when Auto-frame faces is on and found a face. */
function framedKeys(on: boolean, info: AutoFrameInfo | null, shape: AspectId) {
  const keys = on && info?.found ? info.keys[shape] : undefined;
  return keys && keys.length ? keys : null;
}

export const ClipReview = forwardRef<ClipReviewHandle, Props>(function ClipReview({ clipId, onClip, others = 0, folded = false }, ref) {
  const r = useClipReview(clipId, onClip);
  const player = useRef<ClipPlayerHandle>(null);
  const agram = useRef<AudiogramPreviewHandle | null>(null);
  const agramFlush = useRef<(() => Promise<boolean>) | null>(null);
  const isAudiogram = r.data?.clip.kind === 'audiogram';
  const playing = (): Pick<ClipPlayerHandle, 'time' | 'toggle'> | null => (isAudiogram ? agram.current : player.current);
  const [now, setNow] = useState(0);
  const [canCrop, setCanCrop] = useState<boolean | null>(null);
  const [spread, setSpread] = useState('');
  const [unfolded, setUnfolded] = useState(false);
  const [picked, setPicked] = useState<AspectId | null>(null);
  const locked = r.data?.clip.status === 'rendering';
  const words = useMemo(() => r.data?.words ?? [], [r.data?.words]);
  const framing = useAutoFrame(clipId, r.autoFrame && r.data?.clip.kind !== 'audiogram', r.range);

  const edgeHere = (edge: Edge) => {
    const next = setEdgeAt(words, r.range, edge, playing()?.time() ?? r.range.startSec, r.limits);
    if (next && !locked) r.setRange(next);
  };
  const key: ClipReviewHandle['key'] = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || !r.data) return false;
    if (e.key === ' ') { playing()?.toggle(); return true; }
    if (e.key.toLowerCase() === 'i') { edgeHere('start'); return true; }
    if (e.key.toLowerCase() === 'o') { edgeHere('end'); return true; }
    return false;
  };
  useImperativeHandle(ref, () => ({ flush: () => (agramFlush.current ?? r.flush)(), key }));

  const cropForAll = async () => {
    if (!r.data) return;
    await r.flush();
    const reply = (await api.post('/api/clips/crop', { recordingId: r.data.clip.recordingId, cropBias: r.bias })) as { success?: boolean };
    setSpread(reply.success ? 'Used for every moment in this take.' : 'Could not copy the crop. Try again.');
  };
  const onCanCrop = useCallback((can: boolean | null) => setCanCrop(can), []);
  const targetsNow = r.data?.clip.targets;
  const shownNow = picked ?? null;
  const captionView = useMemo((): ClipCaptionView | null => {
    const preset = captionPreset(r.captions);
    if (!preset) return null;
    const targets = targetsNow?.length ? targetsNow : [...DEFAULT_TARGETS];
    const shapes = aspectsOf(targets);
    const aspect = shownNow && shapes.includes(shownNow) ? shownNow : shapes[0] ?? '9:16';
    const { cues, layout } = clipCaptionCues(words, r.range, aspect, ASPECTS[aspect], safeZoneFor(targets, aspect));
    return { preset: brandedPreset(preset, r.data?.captionAccent), cues, layout };
  }, [r.captions, r.range, words, targetsNow, shownNow, r.data?.captionAccent]);
  const extrasInfo = r.data?.extras ?? null;
  const extrasNow = useMemo(() => extrasView(r.extras, extrasInfo, words, r.range), [r.extras, extrasInfo, words, r.range]);

  if (r.failed) return <LoadFailed error={new LoadError(isReachable() ? 'server' : 'offline')} what="this moment" onRetry={r.retry} compact />;
  if (!r.data) return <div role="status" aria-busy="true" aria-label="Loading the preview" className="space-y-2"><Bone className="aspect-video w-full rounded-[14px]" /><Bone className="h-3 w-2/3" /></div>;
  if (isAudiogram) {
    // Typing a title must never move the start or end: keys in a field stay in the field.
    const onKey = (e: React.KeyboardEvent) => { const el = e.target as HTMLElement; if (el.tagName === 'INPUT' || (e.key === ' ' && el.tagName === 'BUTTON')) return; if (key(e)) { e.preventDefault(); e.stopPropagation(); } };
    return <div onKeyDown={onKey}><AudiogramReview r={r} flushRef={agramFlush} keyRef={agram} folded={folded} /></div>;
  }
  const { clip, source } = r.data;
  const targets = clip.targets?.length ? clip.targets : [...DEFAULT_TARGETS];
  const shapes = aspectsOf(targets);
  const shown = picked && shapes.includes(picked) ? picked : shapes[0] ?? '9:16';
  const aspect = { w: ASPECTS[shown].w, h: ASPECTS[shown].h, label: shown };
  const follow = r.data.follow;
  const canFollow = follow.available && FOLLOW_ASPECTS.includes(shown) && canCrop === true;
  const keys = canFollow && r.follow ? follow.keys[shown] ?? null : null;
  const moves = Boolean(keys && movesWithin(keys, r.range.startSec, r.range.endSec));
  const canFrame = FOLLOW_ASPECTS.includes(shown) && canCrop !== null && Boolean(source);
  const frameKeys = canFrame ? framedKeys(r.autoFrame, framing.info, shown) : null;

  return (
    <div
      className="space-y-3" data-testid="clip-review"
      onKeyDown={(e) => {
        const el = e.target as HTMLElement;
        // Space on a button presses that button; everywhere else it plays.
        if (e.key === ' ' && (el.tagName === 'BUTTON' || el.tagName === 'INPUT')) return;
        if (key(e)) { e.preventDefault(); e.stopPropagation(); }
      }}
    >
      {source
        ? <ClipPlayer ref={player} trackId={source.trackId} range={r.range} bias={r.bias} aspect={aspect} size={source} locked={Boolean(locked)} shapes={shapes} onShape={setPicked} safe={safeZoneFor(targets, shown)} onBias={r.setBias} onTime={setNow} onCanCrop={onCanCrop} followKeys={keys} frameKeys={frameKeys} captions={captionView} extras={extrasNow} />
        : <p className="rounded-[14px] bg-[#1B1D21] p-6 text-center text-[14px] text-white/80">This take has no video to play yet.</p>}
      <LengthNote lengthSec={lengthOf(r.range)} targets={targets} locked={Boolean(locked)} onTrim={r.trimToFit} />
      <MusicNotice recordingId={r.data.clip.recordingId} range={r.range} />
      <ClipWords words={words} range={r.range} limits={r.limits} now={now} locked={Boolean(locked)} onRange={r.setRange} onSeek={(sec) => player.current?.playFrom(sec)} />
      {folded && (
        <button type="button" aria-expanded={unfolded} onClick={() => setUnfolded((u) => !u)} className={`rounded px-1 text-[14px] font-medium underline underline-offset-4 ${FOCUS}`}>
          {unfolded ? 'Hide the controls' : 'Change the start, end or crop'}
        </button>
      )}
      {(!folded || unfolded) && (
        <>
        <PlatformPicker targets={targets} locked={Boolean(locked)} onTargets={(next) => { void r.setTargets(next); }} />
        <ClipTrim words={words} range={r.range} limits={r.limits} locked={Boolean(locked)} onRange={r.setRange} suggested={clip.suggested} onReset={() => { void r.reset(); }} canReset={clip.adjusted || r.bias !== 0.5 || !r.follow || r.autoFrame || r.range.startSec !== clip.suggested.startSec || r.range.endSec !== clip.suggested.endSec} />
        <CaptionsRow value={r.captions} locked={Boolean(locked)} phrases={captionView ? captionView.cues.length : 1} onChange={r.setCaptions} />
        {canFrame && <AutoFrameRow on={r.autoFrame} locked={Boolean(locked)} note={autoFrameNote(r.autoFrame, framing.busy, framing.info, follow.from === 'speakers')} onChange={r.setAutoFrame} />}
        {canFollow && !frameKeys && <FollowRow info={follow} on={r.follow} locked={Boolean(locked)} moves={moves} onFollow={r.setFollow} />}
        {canCrop === true && !(canFollow && r.follow) && !frameKeys && <CropRow label={aspect.label} bias={r.bias} locked={Boolean(locked)} note={spread} canSpread={others > 0} onBias={(at) => { setSpread(''); r.setBias(at); }} onSpread={() => { void cropForAll(); }} />}
        <ClipExtrasPanel value={r.extras} info={extrasInfo} words={words} range={r.range} view={extrasNow} locked={Boolean(locked)} following={moves} onChange={r.setExtras} />
        {canCrop === false && <p className="text-[13px] text-[#4A4E55]">This video is already upright, so nothing is cut from the sides.</p>}
        </>
      )}
      <p className="text-[13px]" role="status" data-testid="clip-save">
        {r.save === 'error' ? <span className="text-[#C42A14]">{r.problem}</span>
          : locked ? <span className="text-[#4A4E55]">Being made now{typeof clip.renderProgress === 'number' ? ` (${Math.round(clip.renderProgress * 100)}%)` : ''}. You can change it once that finishes.</span>
          : <span className="text-[#6B6F76]">{r.save === 'saving' ? 'Saving…' : r.save === 'saved' ? 'Saved' : `Made as ${shapes.join(', ')} on Keep.`}</span>}
      </p>
    </div>
  );
});
