// Standalone check for the live meeting assistant's AI answer (services/meetingAssistantAi.ts) with a
// fake language-model client: nothing reaches the network and no key is needed.
//
//   run (from backend/):  npx tsx src/services/__checks__/meeting-assistant-ai.check.ts
//
// Asserts: with no key the call throws LlmError('unavailable') (the route then answers by rules
// with ai 'not-set-up'); cited line numbers map back to lines with their times, once each, in
// order; cited past moments map back to their meeting; a line or moment that was not sent is
// refused; a long meeting sends its most recent part and says earlier lines were left out; the
// prompt carries the span, the past moments and the question; metered as meeting-assistant.

import { createLlmClient, type LlmClient } from '../llm/client';
import { LlmError, type JsonCall, type JsonResult } from '../llm/types';
import { answerLiveAi, liveBody, livePrompt } from '../meetingAssistantAi';
import type { AskMoment } from '../meetingNotesAi';

let failed = 0;
const t = (name: string, ok: boolean, got?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || got === undefined ? '' : ` -> ${JSON.stringify(got)}`}\n`);
};

function fake(answer: unknown): { llm: LlmClient; calls: Array<JsonCall<unknown>> } {
  const calls: Array<JsonCall<unknown>> = [];
  const llm: LlmClient = {
    available: true,
    async generateJson<T>(call: JsonCall<T>): Promise<JsonResult<T>> {
      calls.push(call as JsonCall<unknown>);
      const value = answer as T;
      const problem = call.check?.(value);
      if (problem) throw new LlmError('invalid-output', typeof problem === 'string' ? problem : problem.message);
      return { value, model: 'fake', inputTokens: 1, outputTokens: 1 };
    },
  };
  return { llm, calls };
}

const lines = [
  { id: 'l0', userId: 'u1', name: 'Riya', startMs: 0, text: 'Pricing starts at 29.' },
  { id: 'l1', userId: 'u2', name: 'Sam', startMs: 65_000, text: 'I will send the sheet by Friday.' },
];
const past: AskMoment[] = [{ ref: 'm0', meetingId: 'A', meeting: 'Pricing "v1"', when: new Date('2026-11-20T10:00:00Z'), lineId: 'x1', startMs: 9000, speaker: 'Ana', text: 'Pricing was 25 before.' }];

async function main(): Promise<void> {
  const off = createLlmClient({ apiKey: '', transport: async () => { throw new Error('no network in checks'); }, meter: { record: async () => undefined } });
  try {
    await answerLiveAi(off, 'u1', { question: 'q', lines, span: 'so far', past: [] });
    t('no key: throws', false);
  } catch (e) { t('no key: throws unavailable', e instanceof LlmError && e.code === 'unavailable', (e as Error).message); }

  const good = fake({ answer: 'Sam will send the pricing sheet by Friday.', lines: [1, 1, 0], past: ['m0'] });
  const out = await answerLiveAi(good.llm, 'u1', { question: 'What about pricing?', lines, span: 'so far', past });
  t('answer passed through', out.answer === 'Sam will send the pricing sheet by Friday.');
  t('cited lines once each, in order, with times', out.items.map((i) => i.lineId).join() === 'l0,l1' && out.items[1].startMs === 65_000 && out.items[1].speaker === 'Sam', out.items);
  t('past moment mapped back', out.past.length === 1 && out.past[0].meetingId === 'A');
  t('metered as meeting-assistant', good.calls[0]?.feature === 'meeting-assistant');

  const prompt = livePrompt({ question: 'What about pricing?', lines, span: 'in the last 10 minutes', past });
  t('prompt: span, numbered lines, past moment, question', /<transcript span="in the last 10 minutes">/.test(prompt) && /\[1\] 1:05 Sam:/.test(prompt)
    && /meeting="Pricing 'v1'" date="2026-11-20"/.test(prompt) && /Question: What about pricing\?$/.test(prompt), prompt);
  t('prompt: empty meeting says so', /\(nothing said yet\)/.test(livePrompt({ question: 'q', lines: [], span: 'so far', past: [] })));

  const badLine = fake({ answer: 'x', lines: [7], past: [] });
  try { await answerLiveAi(badLine.llm, 'u1', { question: 'q', lines, span: 'so far', past }); t('unknown line refused', false); } catch (e) { t('unknown line refused', e instanceof LlmError); }
  const badPast = fake({ answer: 'x', lines: [], past: ['m9'] });
  try { await answerLiveAi(badPast.llm, 'u1', { question: 'q', lines, span: 'so far', past }); t('unknown moment refused', false); } catch (e) { t('unknown moment refused', e instanceof LlmError); }

  const long = Array.from({ length: 2000 }, (_, i) => ({ id: `k${i}`, userId: 'u1', name: 'Riya', startMs: i * 1000, text: `Line number ${i} with some words to fill the budget up.` }));
  const { first, body } = liveBody(long);
  t('long meeting: keeps the most recent part', first > 0 && body.endsWith('Line number 1999 with some words to fill the budget up.') && body.length <= 40_000, { first, len: body.length });
  t('long meeting: says earlier lines were left out', /\[earlier lines left out\]/.test(livePrompt({ question: 'q', lines: long, span: 'so far', past: [] })));
  const early = fake({ answer: 'x', lines: [0], past: [] });
  try { await answerLiveAi(early.llm, 'u1', { question: 'q', lines: long, span: 'so far', past: [] }); t('long meeting: a line not sent is refused', false); } catch (e) { t('long meeting: a line not sent is refused', e instanceof LlmError); }

  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
  process.exit(failed ? 1 : 0);
}

void main();
