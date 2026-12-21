/**
 * Directed clipping without Mongo: the prompt rules (utils/clipPrompt.ts),
 * the directed scan with a length range and count (directed.ts), the
 * person's selection, the AI judge's guard against invented lines
 * (directedAi.ts, fake model), and that the automatic detector still keeps
 * its fixed 12-60 s output.
 *
 *   run: npx tsx src/services/clipDirect/__checks__/directed-clips.check.ts
 */
import assert from 'node:assert/strict';
import type { ITranscriptWord } from '../../../models/Transcript';
import { detectClips, candidateForSpan } from '../../clipDetectionService';
import { parsePrompt, stem, matchWindow, sentencesOf } from '../../../utils/clipPrompt';
import { directedCandidates, lengthsFor, MAX_WINDOWS, parseDirectOptions, strideFor } from '../directed';
import { scanContext, scanWindows } from '../../clipDetectionService';
import { aiJudgeCandidates, checkPicks, verifiedLines } from '../directedAi';
import type { LlmClient } from '../../llm';

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try { await fn(); passed++; } catch (e) { process.stderr.write(`FAIL ${name}\n`); throw e; }
}

/** Words at 2.5 a second, sentence after sentence, two speakers taking turns per block. */
function take(blocks: Array<{ speaker: string; text: string }>): ITranscriptWord[] {
  const out: ITranscriptWord[] = [];
  let t = 0;
  for (const b of blocks) {
    for (const w of b.text.split(/\s+/)) { out.push({ text: w, start: t, end: t + 0.35, confidence: 0.95, speaker: b.speaker } as ITranscriptWord); t += 0.4; }
    t += 0.6;
  }
  return out;
}

const FILLER = 'We started the show today by talking about the weather and the trip we took last week to the coast with the whole family.';
const PRICING = 'The price is the hardest part. We moved to a subscription plan at twenty dollars a month and the cost of the free tier went down. People pay for the pro plan when it saves them time.';
const FUNNY = 'And then the dog ate the microphone [laughter] haha that was hilarious honestly. I could not stop laughing at that one.';
const blocks = [
  ...Array.from({ length: 8 }, (_, i) => ({ speaker: i % 2 ? 'B' : 'A', text: FILLER })),
  { speaker: 'A', text: PRICING }, { speaker: 'B', text: 'So what does it cost for a team? Is the price the same?' }, { speaker: 'A', text: PRICING },
  ...Array.from({ length: 6 }, (_, i) => ({ speaker: i % 2 ? 'B' : 'A', text: FILLER })),
  { speaker: 'B', text: FUNNY }, { speaker: 'A', text: FUNNY },
  ...Array.from({ length: 6 }, (_, i) => ({ speaker: i % 2 ? 'B' : 'A', text: FILLER })),
];
const words = take(blocks);
const duration = words[words.length - 1].end + 1;
const pricingAt = words.find((w) => w.text === 'price')?.start ?? 0;
const laughAt = words.find((w) => w.text === '[laughter]')?.start ?? 0;

async function main(): Promise<void> {
  await check('prompt: words, forms and related words', () => {
    const p = parsePrompt('find clips about pricing');
    assert.deepEqual(p.asked, [stem('pricing')]);
    assert.equal(stem('price'), stem('prices'));
    assert.ok(p.related.includes(stem('cost')) && p.related.includes(stem('subscription')));
    assert.deepEqual(parsePrompt('funny moments').intents, ['laugh']);
    assert.deepEqual(parsePrompt('funny moments').asked, []);
    assert.deepEqual(parsePrompt('a hot take on AI').intents, ['hot-take']);
  });

  await check('options: limits and defaults', () => {
    assert.deepEqual(parseDirectOptions({}), { ok: true, value: { prompt: '', minSec: 15, maxSec: 60, count: 5 } });
    assert.equal(parseDirectOptions({ minSec: 2 }).ok, false);
    assert.equal(parseDirectOptions({ minSec: 30, maxSec: 31 }).ok, false);
    assert.equal(parseDirectOptions({ count: 21 }).ok, false);
    assert.equal(parseDirectOptions({ prompt: 'x'.repeat(201) }).ok, false);
    assert.deepEqual(lengthsFor(30, 60), [30, 40, 50, 60]);
    assert.deepEqual(lengthsFor(10, 15), [10, 15]);
  });

  await check('directed: a prompt finds the part about it, with the lines that match', () => {
    const got = directedCandidates(words, duration, parsePrompt('clips about pricing'), { minSec: 15, maxSec: 45 }, 3);
    assert.ok(got.length >= 1 && got.length <= 3, `count ${got.length}`);
    for (const c of got) {
      assert.ok(c.startSec <= pricingAt + 60 && c.endSec >= pricingAt - 5, `about pricing: ${c.startSec}-${c.endSec} vs ${pricingAt}`);
      assert.ok(c.endSec - c.startSec >= 14.5 && c.endSec - c.startSec <= 45.5, `length ${c.endSec - c.startSec}`);
      assert.ok(c.lines.length >= 1 && c.lines.every((l) => /price|cost|plan|pay|subscription|dollars/i.test(l.text)), JSON.stringify(c.lines));
      assert.ok((c.relevance ?? 0) > 0 && c.terms.length > 0);
    }
    const none = directedCandidates(words, duration, parsePrompt('rocket launches'), { minSec: 15, maxSec: 45 }, 3);
    assert.equal(none.length, 0);
  });

  await check('directed: a kind of moment ("funny") finds the laughter, and says so', () => {
    const got = directedCandidates(words, duration, parsePrompt('funny moments'), { minSec: 12, maxSec: 40 }, 2);
    assert.ok(got.length >= 1);
    assert.ok(got[0].startSec <= laughAt && got[0].endSec >= laughAt, `${got[0].startSec}-${got[0].endSec} vs ${laughAt}`);
    assert.ok(got[0].reasons.includes('laughter'), JSON.stringify(got[0].reasons));
  });

  await check('directed: no prompt = the detector with the person\'s length and count', () => {
    const got = directedCandidates(words, duration, parsePrompt(''), { minSec: 50, maxSec: 90 }, 4);
    assert.equal(got.length, 4);
    for (const c of got) assert.ok(c.endSec - c.startSec >= 49.5 && c.endSec - c.startSec <= 90.5, `${c.endSec - c.startSec}`);
  });

  await check('detector: automatic suggestions keep their fixed 12-60 s', () => {
    const auto = detectClips(words, duration, 10);
    assert.ok(auto.length > 0 && auto.every((c) => c.endSec - c.startSec >= 12 && c.endSec - c.startSec <= 60));
  });

  await check('selection: the person\'s words become a clip on word edges', () => {
    const from = words[40].start + 0.1;
    const to = words[52].end - 0.1;
    const c = candidateForSpan(words, duration, from, to);
    assert.ok(c && c.startSec >= from && c.endSec <= to && c.transcript.split(' ').length >= 10);
  });

  await check('selection: starts where the selection starts, mid-sentence, never snapped back to the sentence start', () => {
    // As the transcript's "Make a clip" sends it (frontend lib/clips/directView.ts selectionRange): the first
    // selected word's start to the last one's end. Words 30..55 start mid-sentence (the sentence began at 25)
    // and cross into the next block (e2e content-engine "a transcript selection becomes a clip").
    const c = candidateForSpan(words, duration, words[30].start, words[55].end);
    assert.ok(c);
    assert.equal(c.startSec, words[30].start);
    assert.equal(c.endSec, words[55].end);
    assert.equal(c.transcript.split(' ').length, 26);
    assert.ok(c.transcript.startsWith(words[30].text));
  });

  await check('matching: lines are whole sentences with their time', () => {
    const s = sentencesOf(words);
    const inside = words.filter((w) => w.start >= pricingAt - 1 && w.end <= pricingAt + 20);
    const m = matchWindow(parsePrompt('pricing'), inside, s);
    assert.ok(m && m.lines[0].text.endsWith('.') && Math.abs(m.lines[0].atSec - pricingAt) < 20);
  });

  await check('bounded: a 4-hour take stays within the window cap and the time budget', () => {
    const long: Array<{ speaker: string; text: string }> = [];
    for (let i = 0; i < 2600; i++) long.push({ speaker: i % 2 ? 'B' : 'A', text: i % 97 === 0 ? PRICING : FILLER });
    const w = take(long);
    const dur = w[w.length - 1].end;
    assert.ok(dur > 4 * 3600, `take is ${Math.round(dur / 60)} min`);
    for (const [min, max] of [[5, 180], [15, 60], [60, 90]] as const) {
      const lengths = lengthsFor(min, max);
      const stride = strideFor(min, dur, lengths.length);
      const positions = lengths.reduce((n, l) => n + Math.floor((dur - l) / stride) + 1, 0);
      assert.ok(positions <= MAX_WINDOWS + lengths.length, `${min}-${max}: ${positions} windows`);
      const ctx = scanContext(w, dur, [], undefined, { minSec: min, maxSec: max });
      assert.ok(scanWindows(w, dur, ctx, lengths, stride, 3).length <= MAX_WINDOWS + lengths.length);
    }
    const started = Date.now();
    const got = directedCandidates(w, dur, parsePrompt('pricing'), { minSec: 5, maxSec: 180 }, 20);
    const ms = Date.now() - started;
    assert.ok(got.length > 0, 'found the pricing parts');
    assert.ok(ms < 8000, `took ${ms} ms`);
  });

  await check('AI: invented lines are dropped, answers must cover every id', async () => {
    assert.deepEqual(verifiedLines(['The price is the hardest part', 'We charge a million dollars'], PRICING), ['The price is the hardest part']);
    assert.equal(checkPicks(new Set(['m1', 'm2']), [{ id: 'm1', relevance: 80 }]), 'Answer for every id given.');
    assert.match(checkPicks(new Set(['m1']), [{ id: 'm9', relevance: 80 }]) ?? '', /Unknown id/);
    const fake: LlmClient = {
      available: true,
      generateJson: async <T>() => ({ value: { picks: [{ id: 'm1', relevant: true, relevance: 91, lines: ['People pay for the pro plan', 'Totally made up line here'], reason: 'Talks about the plans and what they cost.' }] } as T, model: 'fake', inputTokens: 1, outputTokens: 1 }),
    };
    const picks = await aiJudgeCandidates(fake, 'u1', 'pricing', [{ id: 'm1', text: PRICING, durationSec: 20 }]);
    assert.deepEqual(picks[0].lines, ['People pay for the pro plan']);
    assert.equal(picks[0].relevance, 91);
  });

  process.stdout.write(`${passed} passed\n`);
}

main().catch((e: unknown) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
