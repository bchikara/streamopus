/**
 * Fits a transcript into a token budget before it goes to the model. A take
 * that fits is sent whole. A longer one is cut into chunks on sentence
 * breaks and each chunk is summarised (by the cheap model), so a three-hour
 * podcast is still described from beginning to end rather than from its
 * first forty minutes. Tokens are estimated at four characters each, which
 * is close for English and errs long for most other languages.
 */

export const CHARS_PER_TOKEN = 4;

export interface BudgetOptions {
  /** Tokens the transcript may take in the final prompt. */
  budgetTokens: number;
  /** Tokens per chunk sent for summarising. */
  chunkTokens: number;
  /** At most this many chunks; longer takes get larger chunks instead. */
  maxChunks: number;
}

export const DEFAULT_BUDGET: BudgetOptions = { budgetTokens: 24_000, chunkTokens: 20_000, maxChunks: 12 };

export interface PreparedTranscript {
  text: string;
  mode: 'full' | 'summarised';
  chunks: number;
}

export type Summarise = (chunk: string, index: number, total: number) => Promise<string>;

export const estimateTokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

/** Cuts text into pieces of at most `maxChars`, at a sentence end or space when there is one. */
export function splitChunks(text: string, maxChars: number): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    const sentence = Math.max(window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! '));
    const space = window.lastIndexOf(' ');
    const cut = sentence > maxChars * 0.5 ? sentence + 1 : space > maxChars * 0.5 ? space : maxChars;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/** Keeps at most `maxChars`, ending on a word, marked as shortened. */
function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const cut = text.lastIndexOf(' ', maxChars - 2);
  return `${text.slice(0, cut > 0 ? cut : maxChars - 2).trim()} …`;
}

export async function fitTranscript(text: string, summarise: Summarise, opts: BudgetOptions = DEFAULT_BUDGET): Promise<PreparedTranscript> {
  const clean = text.replace(/\s+/g, ' ').trim();
  const budgetChars = opts.budgetTokens * CHARS_PER_TOKEN;
  if (clean.length <= budgetChars) return { text: clean, mode: 'full', chunks: 1 };

  const chunkChars = Math.max(opts.chunkTokens * CHARS_PER_TOKEN, Math.ceil(clean.length / opts.maxChunks) + 1);
  const chunks = splitChunks(clean, chunkChars);
  const summaries: string[] = [];
  // In order and one at a time: a long take should not burst the rate limit.
  for (let i = 0; i < chunks.length; i++) summaries.push((await summarise(chunks[i], i, chunks.length)).trim());

  const perPart = Math.floor(budgetChars / summaries.length) - 24;
  const joined = summaries.map((s, i) => `Part ${i + 1} of ${summaries.length}: ${clip(s, perPart)}`).join('\n\n');
  return { text: joined, mode: 'summarised', chunks: chunks.length };
}
