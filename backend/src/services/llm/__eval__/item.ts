import type { OutputType, Score } from './judge';
import type { RuleResult } from './rules';

/** One output the eval scored: what the app produced for one case, its rule checks and (after judging) its rubric scores. */
export interface EvalItem {
  type: OutputType;
  id: string;
  take: string;
  /** The AI answered (not an error and not the app's no-AI fallback). */
  ok: boolean;
  note?: string;
  /** What the creator would see, as Markdown. */
  output: string;
  /** What the output must stay true to (for the judge and the number rule). */
  source: string;
  /** A line for the judge about where this output goes. */
  context: string;
  creator: string;
  rules: RuleResult[];
  /** Type-specific measures (moment ranking accuracy and the like). */
  metrics?: Record<string, number>;
  scores?: Score[];
  judgeMean?: number;
}

export const errorItem = (base: Omit<EvalItem, 'ok' | 'output' | 'rules'>, e: unknown): EvalItem => ({
  ...base, ok: false, output: `(no output: ${(e as Error).message})`, rules: [{ rule: 'answered', ok: false, detail: (e as Error).message }],
});

export const stripSpeakers = (text: string): string => text.replace(/(^|\s)[A-Z][a-z]+: /g, '$1').trim();
