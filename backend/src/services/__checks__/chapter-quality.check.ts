// Chapter quality on the fixture corpus (tracker ai-chapters).
//
//   run (from backend/):  npx tsx src/services/__checks__/chapter-quality.check.ts
//
// Two monologues and two interviews of five subjects each (about 7 minutes,
// fixtures/aiQualityTakes.ts): pauses at the real changes, the new subject
// announced only half the time, interview subjects turned by the host's
// question. Holds: every real change found within 15 s, no false chapters,
// no generic or repeated titles; the YouTube list keeps YouTube's rules; the
// AI titler (fake model) rejects generic and repeated titles and falls back.
// Before/after, measured 2026-12-10 on this corpus: recall 0.75 -> 1.00 (the
// four-minute pace allowed 3 of the 4 changes in a 7 minute take), mean error
// 0.0 s and 0 false starts both times, generic titles 0 -> 0.

import assert from 'node:assert/strict';
import { generateChapters } from '../chapterGenerator';
import { limitsFor } from '../chapterDetectionService';
import { isGenericTitle, keyPhraseTitler } from '../chapterTitler';
import { acceptTitles, aiChapterTitler } from '../chapterTitlerAi';
import { youtubeChapterList, youtubeChapters } from '../metadata/metadataDraft';
import { chapterConversation, chapterTake } from './fixtures/aiQualityTakes';
import { chapterMetrics } from './fixtures/chapterMetrics';
import type { LlmClient } from '../llm/client';
import { LlmError } from '../llm/types';

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try { await fn(); passed++; } catch (e) { failed++; process.stderr.write(`FAIL ${name}\n${(e as Error).message}\n`); }
}

const takes = [
  ['monologue-a', chapterTake(['sourdough', 'pricing', 'hiring', 'marketing', 'equipment'], 21)],
  ['monologue-b', chapterTake(['equipment', 'marketing', 'sourdough', 'hiring', 'pricing'], 22)],
  ['interview-a', chapterConversation(['pricing', 'sourdough', 'marketing', 'hiring', 'equipment'], 31)],
  ['interview-b', chapterConversation(['hiring', 'equipment', 'pricing', 'marketing', 'sourdough'], 32)],
] as const;

function fakeLlm(answer: (user: string) => unknown, available = true): LlmClient {
  return {
    available,
    async generateJson<T>(call: { user: string }) {
      const value = answer(call.user);
      if (value instanceof Error) throw value;
      return { value: value as T, model: 'fake', inputTokens: 1, outputTokens: 1 };
    },
  } as LlmClient;
}

async function main(): Promise<void> {
  const results: Array<{ name: string; t: (typeof takes)[number][1]; chapters: Awaited<ReturnType<typeof generateChapters>>['chapters']; m: ReturnType<typeof chapterMetrics> }> = [];
  for (const [name, t] of takes) {
    const { chapters } = await generateChapters(t.words, t.duration);
    const m = chapterMetrics(chapters, t.changes);
    results.push({ name, t, chapters, m });
    process.stdout.write(`${name}: recall=${m.recall.toFixed(2)} err=${m.meanErrorSec.toFixed(1)}s false=${m.falseStarts} generic=${m.genericTitles.toFixed(2)} | ${chapters.map((c) => c.title).join(' | ')}\n`);
  }

  await check('every real change is a chapter, close to where it happens', () => {
    for (const r of results) { assert.equal(r.m.recall, 1, r.name); assert.ok(r.m.meanErrorSec <= 5, `${r.name} ${r.m.meanErrorSec}`); }
  });
  await check('no chapter where nothing changed', () => { for (const r of results) assert.equal(r.m.falseStarts, 0, r.name); });
  await check('titles are specific and never repeated', () => {
    for (const r of results) { assert.equal(r.m.genericTitles, 0, r.name); assert.equal(r.m.duplicateTitles, 0, r.name); }
  });
  await check('short takes may have a chapter every 80 s, long ones keep the four-minute pace', () => {
    assert.equal(limitsFor(420).maxChapters, 5);
    assert.equal(limitsFor(3600).maxChapters, 17);
    assert.equal(limitsFor(1200).maxChapters, 7);
  });
  await check('generic titles are recognised', () => {
    for (const t of ['Part 3', 'Introduction', 'Q&A', 'this', 'More thoughts']) assert.ok(isGenericTitle(t), t);
    for (const t of ['Pricing a sourdough loaf', 'Hiring the first baker']) assert.ok(!isGenericTitle(t), t);
  });
  await check('YouTube list: first at 0:00, 10 s apart as written, not in the last 10 s, three or more', () => {
    const list = youtubeChapterList([
      { startSec: 2.4, title: 'Start' }, { startSec: 20.9, title: 'A' }, { startSec: 29.9, title: 'Too close' },
      { startSec: 45, title: 'B' }, { startSec: 95, title: 'At the very end' },
    ], 100);
    assert.deepEqual(list.map((c) => [c.startSec, c.title]), [[0, 'Start'], [20, 'A'], [45, 'B']]);
    assert.equal(youtubeChapters([{ startSec: 0, title: 'A' }, { startSec: 60, title: 'B' }]), '');
    const text = youtubeChapters(results[0].chapters.map((c) => ({ startSec: c.startSec, title: c.title })), results[0].t.duration);
    const lines = text.split('\n');
    assert.ok(lines[0].startsWith('0:00 ') && lines.length === results[0].chapters.length, text);
    assert.ok(lines.every((l) => /^\d+:\d{2} \S/.test(l)), text);
  });
  await check('AI titles: generic, repeated and out-of-range answers are refused', () => {
    const got = acceptTitles({ titles: [
      { index: 0, title: '"Feeding a sourdough starter."' }, { index: 1, title: 'Introduction' }, { index: 2, title: 'Feeding a sourdough starter' },
      { index: 3, title: 'Hiring for curiosity' }, { index: 9, title: 'Nowhere' },
    ] }, 4);
    assert.deepEqual(got, ['Feeding a sourdough starter', '', '', 'Hiring for curiosity']);
  });
  await check('AI titler: model titles where good, the transcript titles elsewhere, and on failure', async () => {
    const { segments } = await import('../chapterDetectionService').then((m) => m.segmentChapters(results[0].t.words, results[0].t.duration));
    const rules = await keyPhraseTitler.titles(segments);
    let asked = '';
    const ai = await aiChapterTitler(fakeLlm((user) => { asked = user; return { titles: segments.map((_, i) => ({ index: i, title: i === 1 ? 'Discussion' : `Specific subject ${i}` })) }; }), 'u1').titles(segments);
    assert.equal(ai[0], 'Specific subject 0');
    assert.equal(ai[1], rules[1]);
    assert.ok(!/\d+:\d{2}/.test(asked) && asked.includes('<part index="0">'), 'parts carry words, never times');
    const down = await aiChapterTitler(fakeLlm(() => new LlmError('overloaded', 'busy')), 'u1').titles(segments);
    assert.deepEqual(down, rules);
  });

  process.stdout.write(`chapter-quality: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main();
