// Standalone check for the AI layer of meeting memory (services/meetingMemoryAi.ts) with a fake
// language-model client: nothing reaches the network and no key is needed.
//
//   run (from backend/):  npx tsx src/services/__checks__/meeting-memory-ai.check.ts
//
// Asserts: with no key the real client throws LlmError('unavailable'); facts map names back to
// participants and line numbers to lines, keyed in the 'x:' family, once each; a name not in the
// meeting or a line that does not exist is refused; an empty transcript makes no call; the call is
// metered as meeting-memory on the cheap tier.

import { createLlmClient, type LlmClient } from '../llm/client';
import { LlmError, type JsonCall, type JsonResult } from '../llm/types';
import { memoryFactsAi } from '../meetingMemoryAi';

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

async function main(): Promise<void> {
  const lines = [
    { id: 'l0', userId: 'u1', name: 'Riya', startMs: 0, text: 'How is the pricing page going?' },
    { id: 'l1', userId: 'u2', name: 'Sam', startMs: 12_000, text: 'Nearly there, I am away from the 8th for two weeks.' },
  ];
  const people = [{ userId: 'u1', name: 'Riya' }, { userId: 'u2', name: 'Sam' }];

  const off = createLlmClient({ apiKey: '', transport: async () => { throw new Error('no network in checks'); }, meter: { record: async () => undefined } });
  try {
    await memoryFactsAi(off, 'u1', { lines, people });
    t('no key: throws', false);
  } catch (e) { t('no key: throws unavailable', e instanceof LlmError && e.code === 'unavailable', (e as Error).message); }

  const good = fake({ facts: [
    { text: 'Sam is away for two weeks from Dec 8', about: ['sam'], line: 1 },
    { text: 'Sam is away for two weeks from Dec 8', about: ['Sam'], line: 1 },
    { text: 'The pricing page is nearly done', about: ['Sam', 'Riya'], line: 1 },
  ] });
  const facts = await memoryFactsAi(good.llm, 'u1', { lines, people });
  t('facts: duplicates kept once', facts.length === 2, facts.map((f) => f.text));
  t('facts: names mapped to participants', facts[0].about.length === 1 && facts[0].about[0].userId === 'u2' && facts[0].about[0].name === 'Sam', facts[0].about);
  t('facts: line mapped back', facts[0].lineId === 'l1' && facts[0].startMs === 12_000);
  t('facts: ai family and source', facts.every((f) => f.key.startsWith('x:') && f.source === 'ai' && f.kind === 'person'));
  t('facts: metered as meeting-memory, cheap', good.calls[0]?.feature === 'meeting-memory' && good.calls[0]?.tier === 'cheap');

  const stranger = fake({ facts: [{ text: 'Bob is new', about: ['Bob'], line: 0 }] });
  try { await memoryFactsAi(stranger.llm, 'u1', { lines, people }); t('facts: stranger refused', false); } catch (e) { t('facts: stranger refused', e instanceof LlmError); }
  const badLine = fake({ facts: [{ text: 'x', about: ['Sam'], line: 7 }] });
  try { await memoryFactsAi(badLine.llm, 'u1', { lines, people }); t('facts: unknown line refused', false); } catch (e) { t('facts: unknown line refused', e instanceof LlmError); }
  const nobody = fake({ facts: [{ text: 'x', about: [], line: 0 }] });
  try { await memoryFactsAi(nobody.llm, 'u1', { lines, people }); t('facts: fact about nobody refused', false); } catch (e) { t('facts: fact about nobody refused', e instanceof LlmError); }

  const empty = fake({ facts: [] });
  const none = await memoryFactsAi(empty.llm, 'u1', { lines: [], people });
  t('facts: empty transcript, no call', none.length === 0 && empty.calls.length === 0);

  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
  process.exit(failed ? 1 : 0);
}

void main();
