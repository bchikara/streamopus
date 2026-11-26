import { getLlm, llmAvailable, LLM_UNAVAILABLE_MESSAGE } from './llm';
import type { QuoteCandidate } from '../utils/quoteScore';

/**
 * The optional AI pass over quote suggestions: a language model reorders the
 * heuristic's best lines by how well each stands alone on a card. Off until
 * ANTHROPIC_API_KEY is set; the suggestions work fully without it and the
 * page says calmly that AI ranking is not set up.
 */

export type QuoteAiState = { state: 'ready' } | { state: 'not-set-up'; message: string };

export const quoteAiState = (): QuoteAiState => (llmAvailable() ? { state: 'ready' } : { state: 'not-set-up', message: LLM_UNAVAILABLE_MESSAGE });

/** How many heuristic picks are sent for reranking. */
export const AI_POOL = 20;

const SYSTEM = 'You pick lines from a podcast transcript for shareable quote cards. A good card line stands alone without context, '
  + 'says something specific (a claim, advice, a lesson or a surprising number) and sounds like a person, not a summary. '
  + 'Return the ids of the lines in order from best to worst, leaving out any that need context to make sense.';

/** The candidates in the model's order, best first; throws LlmError('unavailable') without a key. */
export async function aiRankQuotes(userId: string, pool: readonly QuoteCandidate[]): Promise<QuoteCandidate[]> {
  const lines = pool.slice(0, AI_POOL);
  if (!lines.length) return [];
  const known = new Set(lines.map((l) => l.index));
  const { value } = await getLlm().generateJson<{ order: number[] }>({
    userId, feature: 'quote-rank', tier: 'cheap', system: SYSTEM, maxTokens: 400, effort: 'low',
    user: lines.map((l) => `[${l.index}] ${l.text}`).join('\n'),
    schema: { type: 'object', additionalProperties: false, required: ['order'], properties: { order: { type: 'array', items: { type: 'integer' } } } },
    check: (v) => (v.order.every((id) => known.has(id)) ? null : 'Use only the ids given.'),
  });
  const seen = new Set<number>();
  return value.order.filter((id) => !seen.has(id) && seen.add(id)).map((id) => lines.find((l) => l.index === id)).filter((l): l is QuoteCandidate => Boolean(l));
}
