// Standalone check for finding quotable lines without a language model (utils/quoteScore.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/quote-score.check.ts
//
// Asserts on sample transcripts (an interview answer, a rambling chat, a list of questions): only
// complete sentences of 8-35 words are suggested; a strong claim, advice, a number, a "not X but Y"
// turn and a first-person lesson each lift a line and say why; filler-heavy lines, lines that lean on
// what came before and questions are pushed down; a host mark near the line and a clip candidate
// holding it lift it; the top list is ordered, capped, and empty when nothing is worth a card.

import { QUOTE_SUGGESTIONS, scoreQuote, scoreSentences, topQuotes, type QuoteHints, type QuoteSentenceIn } from '../quoteScore';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const none: QuoteHints = { marks: [], clips: [] };
let t = 0;
const line = (text: string, speaker = 'Ada'): QuoteSentenceIn => {
  const words = text.split(/\s+/).length;
  const s = { startSec: t, endSec: t + words * 0.4, text, speaker };
  t = s.endSec + 0.5;
  return s;
};

// An interview answer.
t = 0;
const interview = [
  line('So yeah, thanks for having me on the show today.'),
  line('The biggest mistake founders make is hiring too fast before they know what the job is.'),
  line('I learned that the hard way when we went from five people to forty in a single year.'),
  line('It was not about working harder, but about working on the right thing every single week.'),
  line('Um, you know, like, it was kind of, I mean, basically a lot of stuff, you know.'),
  line('What would you tell someone starting out today?', 'Host'),
  line('Okay.'),
  line('If you want to keep good people, you have to tell them the truth even when it hurts.'),
  line('And that was the thing that happened after that with them and the others too.'),
  line('We grew revenue three times in eighteen months without raising another dollar from anyone.'),
];
const scored = scoreSentences(interview, none);
const by = (fragment: string) => scored.find((c) => c.text.includes(fragment))!;

check(!by('thanks for having me').reasons.length, 'a greeting has no reason to be a quote');
check(by('biggest mistake').reasons.includes('claim'), 'a strong claim is noticed', by('biggest mistake').reasons);
check(by('learned that the hard way').reasons.includes('lesson'), 'a first-person lesson is noticed');
check(by('learned that the hard way').reasons.includes('number'), 'a spoken number is noticed');
check(by('not about working harder').reasons.includes('contrast'), '"not X but Y" is noticed');
check(by('If you want to keep').reasons.includes('advice'), 'advice is noticed');
check(by('three times').reasons.includes('number'), 'a number is noticed');
check(by('Um, you know').score < by('thanks for having me').score, 'a filler-heavy line scores below a plain one', [by('Um, you know').score, by('thanks for having me').score]);
check(!by('What would you tell').quotable, 'a question is never suggested');
check(by('What would you tell').score < 30, 'a question is pushed down', by('What would you tell').score);
check(!by('Okay.').quotable, 'a two-word line is not quotable');
check(by('And that was the thing').score < by('biggest mistake').score - 20, 'a line that leans on context scores well below a claim');

const top = topQuotes(scored);
check(top.length >= 4 && top.length <= QUOTE_SUGGESTIONS, 'several suggestions, capped', top.length);
check(top.every((c) => c.words >= 8 && c.words <= 35 && /[.!]$/.test(c.text)), 'only complete sentences of 8-35 words');
check(top.every((c, i) => i === 0 || top[i - 1].score >= c.score), 'best first');
check(!top.some((c) => /Um, you know|thanks for having|What would|And that was/.test(c.text)), 'filler, greeting, question and context lines left out', top.map((c) => c.text));
check(top.some((c) => c.text.includes('not about working harder')), 'the "not X but Y" line is suggested');

// Length bounds.
t = 0;
const short = scoreQuote(line('Never hire fast, it always hurts.'), 0, none);
check(!short.quotable, 'seven words is too short to suggest', short.words);
const long = scoreQuote(line(`${'We kept building the thing for years and '.repeat(5)}it finally worked.`), 0, none);
check(!long.quotable, 'more than 35 words is too long to suggest', long.words);
const cut = scoreQuote(line('The biggest mistake founders make is hiring too fast before they know'), 0, none);
check(!cut.quotable, 'a sentence cut off without an ending is not complete');

// Hints: a host mark just after a plain line, and a clip that holds another.
t = 0;
const plain = [
  line('We moved the whole team to a four day week last spring and kept it.'),
  line('People came back on Monday with more energy than they ever had before.'),
  line('The office plants also did well during that whole period of the year.'),
];
const base = scoreSentences(plain, none);
const marked = scoreSentences(plain, { marks: [plain[1].endSec + 1], clips: [] });
check(marked[1].score >= base[1].score + 15 && marked[1].reasons.includes('marked'), 'a host mark just after the line lifts it', [base[1].score, marked[1].score]);
check(marked[0].reasons.includes('marked'), 'the mark also reaches a line in its lead-up');
check(!marked[2].reasons.includes('marked') || plain[2].startSec <= plain[1].endSec + 4, 'a line well after the mark is not marked');
const clipped = scoreSentences(plain, { marks: [], clips: [{ startSec: plain[2].startSec - 1, endSec: plain[2].endSec + 1, score: 80 }] });
check(clipped[2].score > base[2].score && clipped[2].reasons.includes('in-clip'), 'a clip candidate holding the line lifts it', [base[2].score, clipped[2].score]);
check(clipped[2].score - base[2].score > scoreSentences(plain, { marks: [], clips: [{ startSec: plain[2].startSec - 1, endSec: plain[2].endSec + 1, score: 10 }] })[2].score - base[2].score, 'a better clip lifts it more');

// A take of nothing but questions and filler gives no suggestions.
t = 0;
const chatter = scoreSentences([
  line('So what do you think about all of that stuff then?'),
  line('Um, like, you know, I mean, it is kind of basically whatever, right?'),
  line('Yeah, yeah, okay, so, um, like, I mean, sure, sort of, you know.'),
], none);
check(topQuotes(chatter).length === 0, 'nothing worth a card gives no suggestions', topQuotes(chatter).map((c) => c.text));

// Low speech-to-text confidence costs points.
t = 0;
const sure = scoreQuote({ ...line('If you want to keep good people, you have to tell them the truth.'), confidence: 0.95 }, 0, none);
const unsure = scoreQuote({ ...sure, confidence: 0.5 }, 0, none);
check(unsure.score < sure.score, 'a line speech-to-text was unsure of scores lower');

process.stdout.write(`quote-score: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
