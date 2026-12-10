// Standalone check for the language-model layer, with no key and no network.
//
//   run (from backend/):  npx tsx src/services/llm/__checks__/llm-client.check.ts
//
// A fake transport stands in for the Messages API. Asserts: no key means
// unavailable and nothing is sent; 429 and 5xx are retried with growing
// waits that respect retry-after, then give up; other 4xx are not retried;
// an answer that breaks the schema is asked for once more, then refused,
// and every answered call is metered with tokens and a cost; the plan cap
// refuses before sending; a long transcript is cut into chunks, summarised
// and fits the budget; and the draft keeps each platform's limits.

import assert from 'node:assert/strict';
import { backoffMs, createLlmClient } from '../client';
import { objectSchema, stringList, stringSchema, validateJson } from '../jsonSchema';
import { estimateCostUsd } from '../pricing';
import { METADATA_SCHEMA, metadataPrompt, type MetadataOutput } from '../prompts';
import { CHARS_PER_TOKEN, estimateTokens, fitTranscript, splitChunks } from '../transcriptBudget';
import { LlmError, LLM_MODELS, type TransportRequest, type TransportResponse, type UsageRow } from '../types';
import { buildDraft, LIMITS, youtubeChapters } from '../../metadata/metadataDraft';
import { checkMetadataEdits } from '../../metadata/metadataEdits';

const SCHEMA = objectSchema({ title: stringSchema(), tags: stringList() });
interface Out { title: string; tags: string[] }

const ok = (value: unknown, usage = { input_tokens: 1000, output_tokens: 200 }): TransportResponse => ({
  status: 200,
  body: { model: LLM_MODELS.default, stop_reason: 'end_turn', content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], usage },
});
const fail = (status: number, retryAfterSec?: number): TransportResponse => ({ status, retryAfterSec, body: { error: { message: `status ${status}` } } });

function harness(replies: Array<TransportResponse | Error>, extra: { apiKey?: string; cap?: () => Promise<string | null> } = {}) {
  const sent: TransportRequest[] = [];
  const waits: number[] = [];
  const rows: UsageRow[] = [];
  const client = createLlmClient({
    apiKey: extra.apiKey ?? 'test-key',
    transport: async (req) => {
      sent.push(req);
      const next = replies.shift();
      if (!next) throw new Error('no more fake replies');
      if (next instanceof Error) throw next;
      return next;
    },
    meter: { record: async (row) => { rows.push(row); } },
    cap: extra.cap,
    maxRetries: 3,
    baseDelayMs: 100,
    maxDelayMs: 1000,
    sleep: async (ms) => { waits.push(ms); },
  });
  return { client, sent, waits, rows };
}

const call = { userId: 'u1', feature: 'test', system: 's', user: 'u', schema: SCHEMA, maxTokens: 100 };

async function expectLlmError(p: Promise<unknown>, code: string): Promise<LlmError> {
  try { await p; } catch (e) {
    assert.ok(e instanceof LlmError, `expected LlmError, got ${String(e)}`);
    assert.equal(e.code, code);
    return e;
  }
  assert.fail(`expected LlmError ${code}`);
}

async function noKey(): Promise<void> {
  const h = harness([ok({ title: 'x', tags: [] })], { apiKey: '' });
  assert.equal(h.client.available, false);
  const e = await expectLlmError(h.client.generateJson<Out>(call), 'unavailable');
  assert.equal(e.message, 'AI writing is coming soon to Cue.');
  assert.equal(h.sent.length, 0, 'no key: nothing is sent');
  assert.equal(h.rows.length, 0);
}

async function requestShape(): Promise<void> {
  const h = harness([ok({ title: 'Hello', tags: ['a'] })]);
  const r = await h.client.generateJson<Out>(call);
  assert.deepEqual(r.value, { title: 'Hello', tags: ['a'] });
  const body = h.sent[0].body as { model: string; output_config: { format: { type: string; schema: unknown } }; fallbacks?: string };
  assert.equal(body.model, 'claude-sonnet-5-5');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.deepEqual(body.output_config.format.schema, SCHEMA);
  assert.equal(body.fallbacks, 'default');
  await harness([ok({ title: 'x', tags: [] })]).client.generateJson<Out>({ ...call, tier: 'cheap' }).then((r2) => assert.equal(r2.value.title, 'x'));
}

async function retries(): Promise<void> {
  const h = harness([fail(429, 2), fail(529), new Error('socket hang up'), ok({ title: 'After retries', tags: [] })]);
  const r = await h.client.generateJson<Out>(call);
  assert.equal(r.value.title, 'After retries');
  assert.equal(h.sent.length, 4);
  assert.equal(h.waits.length, 3);
  assert.ok(h.waits[0] >= 2000, 'retry-after of 2 s is respected');
  assert.ok(h.waits[1] >= 100 && h.waits[1] <= 1000, 'backoff stays under the cap');
  assert.equal(h.rows.length, 1, 'only the answered call is metered');

  const gaveUp = harness([fail(500), fail(502), fail(503), fail(500)]);
  await expectLlmError(gaveUp.client.generateJson<Out>(call), 'overloaded');
  assert.equal(gaveUp.sent.length, 4, 'first try plus 3 retries');

  const bad = harness([fail(400)]);
  const e = await expectLlmError(bad.client.generateJson<Out>(call), 'request');
  assert.equal(e.status, 400);
  assert.equal(bad.sent.length, 1, '400 is not retried');

  const fixed = () => 0.5;
  assert.ok(backoffMs(0, 100, 1000, undefined, fixed) < backoffMs(2, 100, 1000, undefined, fixed), 'waits grow');
  assert.equal(backoffMs(10, 100, 1000, undefined, () => 1), 1000, 'waits are capped');
}

async function invalidOutput(): Promise<void> {
  const repaired = harness([ok({ title: 5, tags: [] }), ok({ title: 'Fixed', tags: [] })]);
  assert.equal((await repaired.client.generateJson<Out>(call)).value.title, 'Fixed');
  assert.equal(repaired.rows.length, 2, 'both answers cost tokens and are metered');

  const broken = harness([ok('not json {'), ok({ title: 'x' })]);
  await expectLlmError(broken.client.generateJson<Out>(call), 'invalid-output');
  assert.equal(broken.sent.length, 2, 'one more try, then give up');
  assert.equal(broken.rows.length, 2);

  const checked = harness([ok({ title: '', tags: [] }), ok({ title: '', tags: [] })]);
  await expectLlmError(checked.client.generateJson<Out>({ ...call, check: (v) => (v.title ? null : 'empty title') }), 'invalid-output');

  const refused = harness([{ status: 200, body: { stop_reason: 'refusal', content: [], usage: { input_tokens: 10, output_tokens: 0 } } }]);
  await expectLlmError(refused.client.generateJson<Out>(call), 'refused');
  // Failed runs are kept for cost but never count against the plan (only usable answers do).
  assert.deepEqual(repaired.rows.map((r) => r.counted), [false, true], 'a repaired answer: the broken one is not counted');
  assert.ok(broken.rows.every((r) => r.counted === false) && checked.rows.every((r) => r.counted === false), 'unusable answers are never counted');
  assert.deepEqual(refused.rows.map((r) => r.counted), [false], 'a refusal is recorded, not counted');

  assert.equal(validateJson({ title: 'a', tags: ['b'] }, SCHEMA), null);
  assert.match(validateJson({ title: 'a' }, SCHEMA) ?? '', /tags is missing/);
  assert.match(validateJson({ title: 'a', tags: [1] }, SCHEMA) ?? '', /tags\[0\]/);
  assert.match(validateJson({ title: 'a', tags: [], extra: 1 }, SCHEMA) ?? '', /not expected/);
}

async function metering(): Promise<void> {
  const h = harness([ok({ title: 'a', tags: [] }, { input_tokens: 10_000, output_tokens: 2_000 })]);
  await h.client.generateJson<Out>({ ...call, userId: 'user-42', feature: 'metadata' });
  assert.equal(h.rows.length, 1);
  const row = h.rows[0];
  assert.equal(row.userId, 'user-42');
  assert.equal(row.feature, 'metadata');
  assert.equal(row.model, 'claude-sonnet-5-5');
  assert.equal(row.inputTokens, 10_000);
  assert.equal(row.outputTokens, 2_000);
  assert.equal(row.costUsd, 0.04, '10k in at $2/M plus 2k out at $10/M');
  assert.ok(row.createdAt instanceof Date);
  assert.equal(estimateCostUsd('claude-haiku-5-5', 1_000_000, 1_000_000), 0.6);

  const capped = harness([ok({ title: 'a', tags: [] })], { cap: async () => 'Monthly AI writing used up.' });
  const e = await expectLlmError(capped.client.generateJson<Out>(call), 'limit');
  assert.equal(e.message, 'Monthly AI writing used up.');
  assert.equal(capped.sent.length, 0, 'over the cap: nothing is sent');
}

async function longTranscript(): Promise<void> {
  const sentence = 'We talked about how a small studio ships a podcast every single week without burning out. ';
  const text = sentence.repeat(6000);
  assert.ok(estimateTokens(text) > 120_000);
  const opts = { budgetTokens: 24_000, chunkTokens: 20_000, maxChunks: 12 };
  const seen: Array<{ len: number; index: number; total: number }> = [];
  const prepared = await fitTranscript(text, async (chunk, index, total) => {
    seen.push({ len: chunk.length, index, total });
    return `Summary ${index + 1}. ${'detail '.repeat(400)}`;
  }, opts);
  assert.equal(prepared.mode, 'summarised');
  assert.ok(prepared.chunks >= 7 && prepared.chunks <= 12, `chunks: ${prepared.chunks}`);
  assert.equal(seen.length, prepared.chunks, 'every chunk is summarised');
  assert.ok(seen.every((s) => s.len <= opts.chunkTokens * CHARS_PER_TOKEN), 'each chunk within its budget');
  assert.ok(estimateTokens(prepared.text) <= opts.budgetTokens, 'the result fits the budget');
  assert.match(prepared.text, /^Part 1 of \d+: Summary 1\./);

  const huge = await fitTranscript(sentence.repeat(60_000), async () => 'short', opts);
  assert.ok(huge.chunks <= 12, 'very long takes use larger chunks, not more of them');

  const short = await fitTranscript('Just a short take.', async () => assert.fail('short takes are not summarised'), opts);
  assert.deepEqual(short, { text: 'Just a short take.', mode: 'full', chunks: 1 });

  const parts = splitChunks('One. Two two. Three three three. Four.', 16);
  assert.ok(parts.every((p) => p.length <= 16) && parts.join(' ').replace(/\s+/g, ' ') === 'One. Two two. Three three three. Four.');

  const p = metadataPrompt({ takeName: 'Ep 1', language: 'en', transcript: prepared.text, mode: 'summarised', chapterTitles: ['Intro'] });
  assert.match(p.user, /summaries of each part/);
  assert.equal(p.schema, METADATA_SCHEMA);
}

function draftLimits(): void {
  const long = (n: number) => 'word '.repeat(n);
  const out: MetadataOutput = {
    titles: ['How we ship weekly', 'How we ship weekly', long(40)],
    description: long(2000),
    tags: ['#podcast', 'podcast', 'weekly shows', ...Array.from({ length: 30 }, (_, i) => `tag number ${i}`)],
    hashtags: ['podcast', '#Weekly Shows', '#a', '#b', '#c', '#d'],
    youtube: { title: 'How we ship weekly', description: long(1100) },
    tiktok: { caption: long(600) },
    linkedin: { post: long(700) },
  };
  const chapters = [{ startSec: 4, title: 'Intro' }, { startSec: 95, title: 'Tools' }, { startSec: 3700, title: 'Questions' }];
  const d = buildDraft(out, chapters);
  assert.equal(d.titles.length, 2, 'duplicates removed');
  assert.ok(d.titles.every((t) => t.length <= LIMITS.title));
  assert.equal(d.chosenTitle, 'How we ship weekly');
  assert.ok(d.platforms.youtube.description.length <= LIMITS.youtubeDescription);
  assert.match(d.platforms.youtube.description, /Chapters\n0:00:00 Intro\n0:01:35 Tools\n1:01:40 Questions$/);
  assert.ok(d.chaptersIncluded);
  assert.ok(d.platforms.tiktok.caption.length <= LIMITS.tiktokCaption);
  assert.ok(d.platforms.linkedin.post.length <= LIMITS.linkedinPost);
  assert.ok(d.platforms.youtube.tags.join(',').length <= LIMITS.youtubeTagsTotal);
  assert.equal(d.tags[0], 'podcast');
  assert.deepEqual(d.hashtags.slice(0, 2), ['#podcast', '#WeeklyShows']);
  assert.equal(d.hashtags.length, 5);
  assert.equal(youtubeChapters(chapters.slice(0, 2)), '', 'YouTube ignores fewer than 3 chapters');

  assert.equal(checkMetadataEdits({ platforms: { tiktok: { caption: 'x'.repeat(LIMITS.tiktokCaption + 1) } } }).ok, false);
  assert.equal(checkMetadataEdits({}).ok, false);
  const edit = checkMetadataEdits({ chosenTitle: '  New   title ', platforms: { youtube: { tags: ['#a', 'b'] } } });
  assert.ok(edit.ok);
  if (edit.ok) assert.deepEqual(edit.set, { chosenTitle: 'New title', 'platforms.youtube.tags': ['a', 'b'] });
}

async function main(): Promise<void> {
  const checks: Array<[string, () => Promise<void> | void]> = [
    ['no key: unavailable, nothing sent', noKey],
    ['request asks for JSON with the schema', requestShape],
    ['retry and backoff on 429/5xx/no answer, not on 400', retries],
    ['schema failures retried once, then refused', invalidOutput],
    ['metering rows and the plan cap', metering],
    ['long transcripts summarised within the budget', longTranscript],
    ['draft keeps platform limits; edits checked', draftLimits],
  ];
  for (const [name, fn] of checks) {
    await fn();
    process.stdout.write(`ok  ${name}\n`);
  }
}

main().catch((e: unknown) => {
  process.stderr.write(`FAIL ${(e as Error).stack ?? String(e)}\n`);
  process.exit(1);
});
