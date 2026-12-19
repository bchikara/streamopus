import { comingSoonLine } from '@/lib/availability';

/**
 * The one calm line for a service this Cue deployment has not turned on yet
 * (AI writing, AI voices, translation, email): "{what} is coming soon to
 * Cue." plus what Cue does instead. Grey, never red: nothing is broken, and
 * nothing for the creator to do (lib/availability.ts 'soon'; the missing
 * key is operator detail for the start-up log and docs, not this line;
 * docs/UX_IMPROVEMENT_BACKLOG.md U5).
 */

export interface NotSetUpProps {
  /** The service, as the sentence's subject: "AI writing", "Translation". */
  what: string;
  /** Plural subject ("AI voices"): "are" instead of "is". */
  plural?: boolean;
  /** What happens instead, one short sentence: "The suggestions come from the transcript." */
  fallback?: string;
  testId?: string;
  /** Inline next to other controls instead of its own paragraph. */
  inline?: boolean;
  className?: string;
}

export function notSetUpLine(what: string, fallback?: string, plural = false): string {
  return comingSoonLine(what, fallback, plural);
}

export function NotSetUp({ what, plural, fallback, testId, inline, className = 'text-[13px] text-[#4A4E55]' }: NotSetUpProps) {
  const text = notSetUpLine(what, fallback, plural);
  return inline
    ? <span data-testid={testId} className={className}>{text}</span>
    : <p data-testid={testId} className={className}>{text}</p>;
}
