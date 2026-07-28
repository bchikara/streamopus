'use client';

import { useState } from 'react';
import { Scissors, Trash2, Check, X, Gauge, HelpCircle, Quote } from 'lucide-react';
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
 * Curation is keep-or-discard only. Rendering media is a later slice, so this
 * surface deliberately does not offer a Download or Post button it can't honour.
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

export function ClipReviewSheet({
  open,
  onClose,
  clips,
  onUpdate,
}: {
  open: boolean;
  onClose: () => void;
  clips: Clip[];
  onUpdate: (id: string, patch: { title?: string; status?: 'suggested' | 'discarded' }) => Promise<boolean>;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const discard = async (id: string) => {
    setBusyId(id);
    await onUpdate(id, { status: 'discarded' });
    setBusyId(null);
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
          prediction of how a clip will perform.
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

            <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
              <span className="text-[11px] text-cue-faint">
                {clip.status === 'ready' ? 'Rendered' : 'Not rendered yet'}
              </span>
              <button
                onClick={() => discard(clip._id)}
                disabled={busyId === clip._id}
                className="inline-flex items-center gap-1.5 rounded-cue px-2.5 py-1.5 text-xs font-medium text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-danger focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 disabled:opacity-50"
              >
                {busyId === clip._id ? <X size={13} /> : <Trash2 size={13} />}
                Discard
              </button>
            </div>
          </article>
        ))}
      </div>
    </Sheet>
  );
}
