// Standalone check for the AI layer over meetings (services/meetingNotesAi.ts) with a fake
// language-model client: nothing reaches the network and no key is needed.
//
//   run (from backend/):  npx tsx src/services/__checks__/meeting-notes-ai.check.ts
//
// Asserts: with no key the real client is unavailable and the call throws LlmError('unavailable')
// (the routes answer 503 ai-unavailable); written notes map line numbers back to line ids and
// times, owners to participants, said deadlines to dates; the output check refuses an owner who
// was not in the meeting or a line that does not exist; ask sends only the found moments, keeps
// the sources it was given, once each, and skips the call when nothing was found.

import { createLlmClient, type LlmClient } from '../llm/client';
import { LlmError, type JsonCall, type JsonResult } from '../llm/types';
import { askMeetingsAi, askPrompt, notesPrompt, writeNotesAi, type AskMoment } from '../meetingNotesAi';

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
  const off = createLlmClient({ apiKey: '', transport: async () => { throw new Error('no network in checks'); }, meter: { record: async () => undefined } });
  t('no key: not available', off.available === false);
  try {
    await writeNotesAi(off, 'u1', { lines: [], people: [], startedAt: new Date() });
    t('no key: throws', false);
  } catch (e) { t('no key: throws unavailable', e instanceof LlmError && e.code === 'unavailable', (e as Error).message); }

  const lines = [
    { id: 'l0', userId: 'u1', name: 'Riya', startMs: 0, text: 'We agreed on January.' },
    { id: 'l1', userId: 'u2', name: 'Sam', startMs: 12_000, text: 'I will send the budget by Friday.' },
  ];
  const people = [{ userId: 'u1', name: 'Riya' }, { userId: 'u2', name: 'Sam' }];
  const start = new Date('2026-11-25T15:00:00Z');
  const good = fake({ summary: 'Budget and launch.', decisions: [{ text: 'Launch in January', line: 0 }], actions: [{ text: 'Send the budget', owner: 'Sam', due: 'by Friday', line: 1 }] });
  const notes = await writeNotesAi(good.llm, 'u1', { lines, people, startedAt: start });
  t('notes: decision linked to its line', notes.decisions[0]?.lineId === 'l0' && notes.decisions[0].startMs === 0, notes.decisions);
  t('notes: owner mapped to participant', notes.actions[0]?.ownerUserId === 'u2', notes.actions);
  t('notes: deadline to a date', notes.actions[0]?.due === '2026-11-27' && notes.actions[0].dueText === 'by Friday', notes.actions);
  t('notes: action starts unticked', notes.actions[0]?.done === false);
  t('notes: prompt lists participants and numbered lines', /Participants: Riya, Sam/.test(notesPrompt(lines, people)) && /\[1\] 0:12 Sam:/.test(notesPrompt(lines, people)));
  t('notes: metered as meeting-notes', good.calls[0]?.feature === 'meeting-notes');

  const stranger = fake({ summary: '', decisions: [], actions: [{ text: 'x', owner: 'Bob', due: '', line: 1 }] });
  try { await writeNotesAi(stranger.llm, 'u1', { lines, people, startedAt: start }); t('notes: stranger owner refused', false); } catch (e) { t('notes: stranger owner refused', e instanceof LlmError); }
  const badLine = fake({ summary: '', decisions: [{ text: 'x', line: 9 }], actions: [] });
  try { await writeNotesAi(badLine.llm, 'u1', { lines, people, startedAt: start }); t('notes: unknown line refused', false); } catch (e) { t('notes: unknown line refused', e instanceof LlmError); }

  const moments: AskMoment[] = [
    { ref: 'm0', meetingId: 'A', meeting: 'Sync "one"', when: start, lineId: 'l1', startMs: 12_000, speaker: 'Sam', text: 'Budget by Friday.' },
    { ref: 'm1', meetingId: 'B', meeting: 'Review', when: start, lineId: 'x9', startMs: 60_000, speaker: 'Ana', text: 'Vendor signed.' },
  ];
  const ask = fake({ answer: 'Sam sends the budget by Friday.', sources: ['m0', 'm0'] });
  const answer = await askMeetingsAi(ask.llm, 'u1', 'When is the budget due?', moments);
  t('ask: answer passed through', answer.answer === 'Sam sends the budget by Friday.');
  t('ask: sources once each, with meeting and time', answer.sources.length === 1 && answer.sources[0].meetingId === 'A' && answer.sources[0].startMs === 12_000, answer.sources);
  t('ask: prompt holds only the moments and the question', /<moment id="m1" meeting="Review"/.test(askPrompt('q?', moments)) && /meeting="Sync 'one'"/.test(askPrompt('q?', moments)) && /Question: q\?$/.test(askPrompt('q?', moments)));
  const unknown = fake({ answer: 'x', sources: ['m7'] });
  try { await askMeetingsAi(unknown.llm, 'u1', 'q', moments); t('ask: unknown source refused', false); } catch (e) { t('ask: unknown source refused', e instanceof LlmError); }
  const none = fake({ answer: 'never', sources: [] });
  const empty = await askMeetingsAi(none.llm, 'u1', 'q', []);
  t('ask: nothing found, no call', empty.answer === '' && none.calls.length === 0);

  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
  process.exit(failed ? 1 : 0);
}

void main();
