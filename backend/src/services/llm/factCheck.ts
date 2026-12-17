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
const CURRENCIES: Array<{ symbol: string; said: RegExp }> = [
  { symbol: '$', said: /\$|dollar|\busd\b|bucks/i },
  { symbol: '£', said: /£|pound|\bgbp\b|quid/i },
  { symbol: '€', said: /€|euro|\beur\b/i },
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

/** A check message for JsonCall, or null when every figure is said. */
export function figuresProblem(text: string, source: string): string | null {
  const unsaid = unsaidFigures(text, source);
  return unsaid.length ? `Use only numbers and currencies said in the transcript, exactly as said (not said: ${unsaid.join(', ')}).` : null;
}
