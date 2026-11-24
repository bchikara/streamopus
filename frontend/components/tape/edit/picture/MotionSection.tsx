'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { FOLLOW_CHOICES, STEADY_CHOICES, footageLine, keysFor, readyKey, steadyKind, windowShare, type FootageView } from '@/lib/edit/footage';
import { startFootage, subjectSamples } from '@/lib/edit/footageApi';
import type { FollowMode, SteadyStrength } from '@/lib/edit/keepInFrame';
import { canvasOf } from '@/lib/edit/layout';
import type { Picture } from '@/lib/edit/picture';
import { pictureOf, setPicture } from '@/lib/edit/pictureOps';
import { Switch } from '../../settings/parts';
import { Choice } from '../export/Choice';
import type { Editor } from '../editor';
import { Section, type PictureTarget } from './controls';
import { useSteadyViews } from './useSteady';

/**
 * Steady picture and Keep in frame for one person's camera.
 *
 * Pattern (design-inspiration): CapCut puts Stabilize and Auto reframe on the selected clip with a
 * few named levels (Least cropping / Recommended / Most stable) instead of numbers; Premiere's Auto
 * Reframe offers three motion presets; Descript's Studio Sound shows one switch whose work happens
 * in the background. So: one row of named choices for steadying, one switch plus Calm / Follow for
 * Keep in frame, each with a calm one-line status while the server works ("Preparing steady
 * picture… 40%"); editing is never blocked and the preview keeps the original until the result is
 * ready. A punch-in with its own focus still wins over Keep in frame where it is set.
 */

const POLL_MS = 3000;
const TONE: Record<string, string> = { working: 'text-[#4A4E55]', ready: 'text-black', failed: 'text-[#4A4E55]', none: '' };

function Status({ line, testId }: { line: { text: string; tone: string }; testId: string }) {
  if (!line.text) return null;
  return (
    <p role="status" aria-live="polite" data-testid={testId} data-tone={line.tone} className={`flex items-center gap-1.5 text-[12px] leading-snug ${TONE[line.tone]}`}>
      {line.tone === 'working' && <Loader2 size={12} className="shrink-0 animate-spin" aria-hidden />}{line.text}
    </p>
  );
}

/** The camera file this target's picture plays, in the source at the playhead. */
function cameraOf(editor: Editor, target: PictureTarget) {
  const source = target.here ? editor.sources.added.get(target.here) : editor.source;
  return source?.people.find((p) => p.id === target.personId)?.video;
}

/** Writes this person's picture from the latest document (a result that arrives later never undoes edits made meanwhile). */
function writePicture(editor: Editor, target: PictureTarget, change: (p: Picture) => Picture, label: string) {
  const doc = editor.store.current();
  const base = pictureOf(doc, target.personId, target.kind, target.src) ?? {};
  editor.store.commit(setPicture(doc, target.personId, target.kind, change(base), target.src), label);
}

function SteadyRow({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const steady = target.picture.steady;
  const views = useSteadyViews();
  const media = cameraOf(editor, target);
  const view = media && steady ? views.get(readyKey(media.trackId, steadyKind(steady))) : undefined;
  const pick = (id: SteadyStrength | 'off') => {
    if ((steady ?? 'off') === id) return;
    writePicture(editor, target, (p) => { const n = { ...p }; if (id === 'off') delete n.steady; else n.steady = id; return n; }, id === 'off' ? `Turned off steady picture for ${target.name}` : `Steady picture ${id} for ${target.name}`);
  };
  const hint = STEADY_CHOICES.find((c) => c.id === (steady ?? 'off'))?.hint ?? '';
  return (
    <div className="space-y-1.5" data-testid="picture-steady" data-steady={steady ?? 'off'}>
      <p className="text-[12px] font-medium">Steady picture</p>
      <Choice label="Steady picture" value={steady ?? 'off'} options={STEADY_CHOICES} onPick={pick} />
      <p className="text-[12px] text-[#4A4E55]">{hint}</p>
      <Status line={steady ? footageLine(view ? [view] : [{ trackId: '', status: 'queued', progress: 0 }], 'steady') : { text: '', tone: 'none' }} testId="picture-steady-status" />
    </div>
  );
}

/** Asks for where the person is, waits for it, and writes the keyframes; `want` is the mode asked for (null: nothing pending). */
function useFollowJob(editor: Editor, target: PictureTarget, want: FollowMode | null, done: () => void) {
  const [view, setView] = useState<FootageView | null>(null);
  const [empty, setEmpty] = useState(false);
  const media = cameraOf(editor, target);
  const trackId = media?.trackId;
  useEffect(() => {
    if (!want || !trackId) return;
    let alive = true;
    let timer = 0;
    setEmpty(false);
    const ask = async () => {
      const [v] = (await startFootage([trackId], 'subject')) ?? [];
      if (!alive) return;
      setView(v ?? null);
      if (v?.status === 'ready') {
        const samples = await subjectSamples(trackId);
        if (!alive) return;
        const doc = editor.store.current();
        const canvas = canvasOf(doc.format);
        const pic = pictureOf(doc, target.personId, target.kind, target.src);
        const keys = samples ? keysFor(samples, want, windowShare(pic, { w: media?.width ?? 16, h: media?.height ?? 9 }, canvas)) : [];
        if (keys.length) writePicture(editor, target, (p) => ({ ...p, follow: { mode: want, keys } }), `Keep ${target.name} in frame`);
        else setEmpty(true);
        done();
        return;
      }
      if (v?.status === 'error') { done(); return; }
      timer = window.setTimeout(() => void ask(), POLL_MS);
    };
    void ask();
    return () => { alive = false; window.clearTimeout(timer); };
    // The job is keyed by what is asked and for which camera; the rest is read when the answer comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, trackId]);
  return { view, empty, trackId };
}

function FollowRow({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const follow = target.picture.follow;
  const [want, setWant] = useState<FollowMode | null>(null);
  const job = useFollowJob(editor, target, want, () => setWant(null));
  const on = Boolean(follow) || want !== null;
  const mode = want ?? follow?.mode ?? 'calm';
  const setOn = (next: boolean) => {
    if (next) { setWant(mode); return; }
    setWant(null);
    writePicture(editor, target, (p) => { const n = { ...p }; delete n.follow; return n; }, `Stopped keeping ${target.name} in frame`);
  };
  const line = want && job.view ? footageLine([job.view], 'subject')
    : job.view?.status === 'error' ? footageLine([job.view], 'subject')
      : job.empty ? { text: 'Nobody was found in this footage, so the frame stays where you set it.', tone: 'failed' }
        : follow ? { text: `Following ${target.name}: ${follow.keys.length} keyframes. Reframe works again when this is off.`, tone: 'ready' } : { text: '', tone: 'none' };
  return (
    <div className="space-y-1.5" data-testid="picture-follow" data-on={on} data-keys={follow?.keys.length ?? 0}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium">Keep in frame</p>
        <span data-testid="picture-follow-switch"><Switch label="Keep in frame" on={on} onChange={setOn} /></span>
      </div>
      <p className="text-[12px] text-[#4A4E55]">When the canvas is narrower than the camera (9:16, square), the frame follows {target.name} instead of staying in the middle.</p>
      {on && <Choice label="How closely to follow" value={mode} options={FOLLOW_CHOICES} onPick={(m) => { if (m !== mode) setWant(m); }} disabled={!job.trackId} />}
      {on && <p className="text-[12px] text-[#4A4E55]">{FOLLOW_CHOICES.find((c) => c.id === mode)?.hint}</p>}
      <Status line={line} testId="picture-follow-status" />
    </div>
  );
}

export function MotionSection({ editor, target }: { editor: Editor; target: PictureTarget }) {
  if (target.kind !== 'camera' || !cameraOf(editor, target)) return null;
  return (
    <Section title="Motion">
      <SteadyRow editor={editor} target={target} />
      <FollowRow editor={editor} target={target} />
    </Section>
  );
}
