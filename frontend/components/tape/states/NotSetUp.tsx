/**
 * The one calm line for a service this server has no key for yet (AI writing,
 * AI voices, translation, email): "{what} is not set up on this server yet."
 * plus what Cue does instead. Grey, never red: nothing is broken, the owner
 * adds the key later (docs/UX_IMPROVEMENT_BACKLOG.md U5).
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
  return `${what} ${plural ? 'are' : 'is'} not set up on this server yet.${fallback ? ` ${fallback}` : ''}`;
}

export function NotSetUp({ what, plural, fallback, testId, inline, className = 'text-[13px] text-[#4A4E55]' }: NotSetUpProps) {
  const text = notSetUpLine(what, fallback, plural);
  return inline
    ? <span data-testid={testId} className={className}>{text}</span>
    : <p data-testid={testId} className={className}>{text}</p>;
}
