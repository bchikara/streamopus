/**
 * List prices in US dollars per million tokens (Anthropic API, 2026-11).
 * Only used to estimate what a call cost for metering and plan caps; the
 * invoice is the truth. An unknown model is priced as the default one.
 */

interface Price { inputPerMTok: number; outputPerMTok: number }

const PRICES: Record<string, Price> = {
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
  'claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
  'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20 },
};

const FALLBACK = PRICES['claude-sonnet-5-5'];

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES[model] ?? FALLBACK;
  const usd = (inputTokens * p.inputPerMTok + outputTokens * p.outputPerMTok) / 1_000_000;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
