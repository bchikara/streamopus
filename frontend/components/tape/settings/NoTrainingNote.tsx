import { ShieldCheck } from 'lucide-react';

/**
 * The no-training promise (ux-ai-trust). Adobe's Content Credentials and
 * its "we don't train Firefly on your content" page are the pattern: one
 * plain sentence first, then what it covers, never buried in the terms.
 * The wording waits for owner/legal sign-off (docs/OWNER_ACTIONS.md); the
 * provider settings behind it are in docs/legal/AI_NO_TRAINING.md.
 */

export const NO_TRAINING_LINE = 'We never train AI models on your content.';

export function NoTrainingNote({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`flex gap-3 rounded-[20px] border-[1.5px] border-black bg-white ${compact ? 'px-4 py-3' : 'px-5 py-4'}`} data-testid="no-training">
      <ShieldCheck size={20} className="mt-0.5 shrink-0" aria-hidden />
      <div className="space-y-1">
        <p className="text-[15px] font-semibold">{NO_TRAINING_LINE}</p>
        {!compact && (
          <p className="text-[14px] leading-snug text-[#4A4E55]">
            Your recordings, voices, transcripts, clips and posts are sent to AI services only to do the work you ask for, under terms that do not let those services train on them. Cue does not use them to train any model either.
          </p>
        )}
      </div>
    </div>
  );
}

/** The same promise on the pricing page, under the plans (one band, before the questions). */
export function NoTrainingBand() {
  return (
    <section className="mx-auto max-w-[1280px] px-5 pb-16 sm:px-8" aria-label="Your content and AI">
      <NoTrainingNote />
    </section>
  );
}
