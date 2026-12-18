import type { CheckProblem } from './types';

/**
 * A cheap guard for short creator copy (clip posts, moment hooks): numbers
 * and currency symbols in the model's words that the transcript never says.
 * The AI quality eval (llm/__eval__) caught "$39" written for "39 pounds" and
 * numbers the speaker never said; used as a JsonCall check, such an answer
 * is asked for once more. Spelled-out numbers up to the tens are read as
 * digits so "twenty minutes" said and "20 minutes" written still match.
 */

const NUMBER = /\d+(?:[.,]\d+)?/g;
const WORDS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19',
  twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80', ninety: '90', hundred: '100', thousand: '1000',
};
const CURRENCIES: Array<{ symbol: string; name: string; said: RegExp }> = [
  { symbol: '$', name: 'dollars', said: /\$|dollar|\busd\b|bucks/i },
  { symbol: '£', name: 'pounds', said: /£|pound|\bgbp\b|quid/i },
  { symbol: '€', name: 'euros', said: /€|euro|\beur\b/i },
];

const norm = (n: string): string => n.replace(',', '.');

function saidNumbers(source: string): Set<string> {
  const out = new Set((source.match(NUMBER) ?? []).map(norm));
  for (const w of source.toLowerCase().match(/[a-z]+/g) ?? []) if (WORDS[w]) out.add(WORDS[w]);
  return out;
}

/** The numbers and currency symbols in `text` that `source` does not say; empty when all are said. */
export function unsaidFigures(text: string, source: string): string[] {
  const said = saidNumbers(source);
  const out = (text.match(NUMBER) ?? []).map(norm).filter((n) => !said.has(n));
  for (const c of CURRENCIES) if (text.includes(c.symbol) && !c.said.test(source)) out.push(c.symbol);
  return [...new Set(out)];
}

/**
 * A check message for JsonCall, or null when every figure is said. It names
 * what was wrong in words the model can act on ("you wrote $ (dollars) but
 * the speaker says pounds"), since the client's retry sends it back.
 */
export function figuresProblem(text: string, source: string): CheckProblem | null {
  const unsaid = unsaidFigures(text, source);
  if (!unsaid.length) return null;
  const notes: string[] = [];
  const numbers = unsaid.filter((n) => !CURRENCIES.some((c) => c.symbol === n));
  if (numbers.length) notes.push(`you wrote ${numbers.join(', ')}, which the transcript never says`);
  for (const c of CURRENCIES.filter((x) => unsaid.includes(x.symbol))) {
    const said = CURRENCIES.filter((x) => x.said.test(source)).map((x) => `${x.name} (${x.symbol})`);
    notes.push(`you wrote ${c.symbol} (${c.name}) but the speaker ${said.length ? `says ${said.join(' and ')}` : 'names no currency'}`);
  }
  return { code: 'figures', message: `${notes.join('; ')}. Use only numbers and currencies said in the transcript, exactly as said.` };
}
