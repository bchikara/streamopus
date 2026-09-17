'use client';

import { useState } from 'react';
import {
  Scissors, Trash2, Check, X, Gauge, HelpCircle, Quote,
  Download, Loader2, AlertCircle, RotateCw,
} from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import type { Clip } from '@/types/clip';

/**
 * Review real detected clips.
 *
 * Design intent: the score is shown WITH the signals behind it, never alone.
 * A bare number invites the reader to treat it as a prediction — which is what
 * the mock UI did with "virality 94". Showing pace / hooks / questions makes the
 * ranking explainable and keeps the claim honest: this is "why we surfaced it",
 * not "how it will perform".
 *
 * Keep -> render -> download, per clip, inline. Reference: Vercel's deploy
 * states and Descript's export — the job's state lives ON the item and the page
 * stays usable while it runs, so committing to a clip never blocks reviewing the
 * next one. Download appears only once media genuinely exists (Riverside);
 * offering it earlier would repeat the overclaiming this surface exists to undo.
 *
 * No percentage bar: ffmpeg gives us no progress for a cut this short, and a bar
 * filling toward an unknown finish is the anti-pattern the design checklist
 * names. An indeterminate, honest "Rendering…" is the truthful affordance.
 *
 * There is still no Post button — publishing isn't built.
 */

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Plain-language read of the score, so the number isn't the whole message. */
function scoreLabel(score: number): string {
  if (score >= 65) return 'Strong candidate';
  if (score >= 45) return 'Worth a look';
  return 'Weak signal';
}

function SignalChip({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] px-2 py-0.5 text-[11px] text-cue-muted">
      {icon}
      {label}
    </span>
  );
}

/** Per-clip action row: the keep -> rendering -> ready/error ladder. */
function ClipActions({
  clip, busy, onKeep, onDownload,
}: {
  clip: Clip;
  busy: boolean;
  onKeep: () => void;
  onDownload: () => void;
}) {
  const btn = 'inline-flex items-center gap-1.5 rounded-cue px-2.5 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 disabled:opacity-50';

  if (clip.status === 'rendering') {
    return (
      <span className={`${btn} text-cue-muted`} role="status" aria-live="polite">
        <Loader2 size={13} className="animate-spin" />
        Rendering…
      </span>
    );
  }

  if (clip.status === 'ready') {
    return (
      <button onClick={onDownload} disabled={busy} className={`${btn} bg-cue-lime/10 text-cue-lime hover:bg-cue-lime/15`}>
        <Download size={13} />
        Download
      </button>
    );
  }

  if (clip.status === 'error') {
    return (
      <button onClick={onKeep} disabled={busy} className={`${btn} text-cue-warn hover:bg-white/[0.06]`}>
        <RotateCw size={13} />
        Try again
      </button>
    );
  }

  return (
    <button onClick={onKeep} disabled={busy} className={`${btn} bg-cue-lime/10 text-cue-lime hover:bg-cue-lime/15`}>
      <Scissors size={13} />
      Keep
    </button>
  );
}

export function ClipReviewSheet({
  open,
  onClose,
  clips,
  onUpdate,
  onRender,
  onDownload,
}: {
  open: boolean;
  onClose: () => void;
  clips: Clip[];
  onUpdate: (id: string, patch: { title?: string; status?: 'suggested' | 'discarded' }) => Promise<boolean>;
  onRender: (id: string) => Promise<boolean>;
  onDownload: (id: string) => Promise<string | null>;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const discard = async (id: string) => {
    setBusyId(id);
    await onUpdate(id, { status: 'discarded' });
    setBusyId(null);
  };

  const keep = async (id: string) => {
    setBusyId(id);
    await onRender(id);
    setBusyId(null);
  };

  const download = async (id: string) => {
    setBusyId(id);
    const url = await onDownload(id);
    setBusyId(null);
    // Signed URL opens in a new tab: the bucket is private, so a stored path
    // can't be linked directly, and the link expires.
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      side="right"
      width="w-[420px]"
      title={`Suggested clips${clips.length ? ` (${clips.length})` : ''}`}
    >
      <div className="space-y-3 p-4">
        <p className="text-xs leading-relaxed text-cue-faint">
          Ranked by transcript signals — speaking pace, hook phrases, questions and
          transcription confidence. It’s a ranking of what’s worth reviewing, not a
          prediction of how a clip will perform. Keep one to cut it to a vertical
          9:16 file you can download.
        </p>

        {clips.length === 0 && (
          <div className="rounded-cue-lg border border-white/[0.06] bg-cue-raised/50 p-6 text-center">
            <Scissors className="mx-auto mb-3 h-6 w-6 text-cue-faint" />
            <p className="text-sm font-medium text-cue-text">Nothing suggested yet</p>
            <p className="mt-1 text-xs leading-relaxed text-cue-muted">
              Clips are detected from a recording’s transcript, so record something
              with speech and check back once processing finishes.
            </p>
          </div>
        )}

        {clips.map((clip) => (
          <article
            key={clip._id}
            className="rounded-cue-lg border border-white/[0.06] bg-cue-raised/50 p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-medium leading-snug text-cue-text">{clip.title}</h3>
                <p className="mt-0.5 font-mono text-[11px] text-cue-faint">
                  {fmtTime(clip.startSec)} – {fmtTime(clip.endSec)}
                  {' · '}
                  {Math.round(clip.signals.durationSec)}s
                </p>
              </div>
              <div className="flex-shrink-0 text-right">
                <div className="font-mono text-lg font-semibold leading-none text-cue-lime">
                  {clip.score}
                </div>
                <div className="mt-0.5 text-[10px] uppercase tracking-wide text-cue-faint">
                  {scoreLabel(clip.score)}
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              <SignalChip
                icon={<Gauge size={11} />}
                label={`${clip.signals.paceRatio.toFixed(2)}× pace`}
              />
              {clip.signals.hookCount > 0 && (
                <SignalChip icon={<Quote size={11} />} label={`${clip.signals.hookCount} hooks`} />
              )}
              {clip.signals.questionCount > 0 && (
                <SignalChip
                  icon={<HelpCircle size={11} />}
                  label={`${clip.signals.questionCount} question${clip.signals.questionCount === 1 ? '' : 's'}`}
                />
              )}
              <SignalChip
                icon={<Check size={11} />}
                label={`${Math.round(clip.signals.meanConfidence * 100)}% transcript`}
              />
            </div>

            <p className="mt-3 line-clamp-3 text-xs leading-relaxed text-cue-muted">
              {clip.transcript}
            </p>

            {clip.status === 'error' && clip.error && (
              <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-cue-warn">
                <AlertCircle size={12} className="mt-px flex-shrink-0" />
                {clip.error}
              </p>
            )}

            <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
              <button
                onClick={() => discard(clip._id)}
                disabled={busyId === clip._id}
                className="inline-flex items-center gap-1.5 rounded-cue px-2.5 py-1.5 text-xs font-medium text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-danger focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 disabled:opacity-50"
              >
                {busyId === clip._id ? <X size={13} /> : <Trash2 size={13} />}
                Discard
              </button>
              <ClipActions
                clip={clip}
                busy={busyId === clip._id}
                onKeep={() => keep(clip._id)}
                onDownload={() => download(clip._id)}
              />
            </div>
          </article>
        ))}
      </div>
    </Sheet>
  );
}
