// The AI writing quality round two (reports/ai-quality/README.md), no key and no network.
//
//   run (from backend/):  npx tsx src/services/llm/__checks__/ai-feedback.check.ts
//
// Asserts: a failed check is retried once with the model's own answer and
// the specific problem as a follow-up turn (a cut-off answer is re-asked
// with a note instead), then the existing refusal; a `prefer` wish is asked
// for again but its answer is still used when the retry is no better, and
// only the answer used is counted; the figure check names the currency the
// speaker used; the creator's past posts are picked (same platform, never
// rejected, creator-written first, newest first, capped, links and Cue's
// label lines out) and quoted into writing calls only; the SEO keyword is
// a topic noun, never a name ("discount", not "marcus"); chapter, caption
// and Engager wishes say what to fix; a failed check logs only its code,
// feature, attempt and soft flag (no answer or transcript text).

import assert from 'node:assert/strict';
import { asProblem, checkLogFields, createLlmClient } from '../client';
import { logger } from '../../../utils/logger';
import { figuresProblem } from '../factCheck';
import { objectSchema, stringSchema } from '../jsonSchema';
import { feedbackMessage, retryMessages } from '../retryFeedback';
import { cleanExample, pickStyleExamples, styleExamplesBlock, type StyleCandidate } from '../styleExamples';
import { LLM_MODELS, LlmError, type TransportRequest, type TransportResponse, type UsageRow } from '../types';
import { namesIn, topicKeyword } from '../../../utils/seoKeyword';
import { chapterProblem } from '../../chapterTitlerAi';
import { captionWish } from '../../publisher/copy';
import { internalSourceProblem } from '../../engage/draft';
import { postTextOf } from '../styleSource';

const SCHEMA = objectSchema({ title: stringSchema() });
const ok = (value: unknown, stop = 'end_turn'): TransportResponse => ({
  status: 200,
  body: { model: LLM_MODELS.cheap, stop_reason: stop, content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], usage: { input_tokens: 100, output_tokens: 20 } },
});

function harness(replies: TransportResponse[], examples?: StyleCandidate[]) {
  const sent: TransportRequest[] = [];
  const rows: UsageRow[] = [];
  const client = createLlmClient({
    apiKey: 'k', meter: { record: async (r) => { rows.push(r); } }, sleep: async () => undefined,
    transport: async (req) => { sent.push(req); const r = replies.shift(); if (!r) throw new Error('no reply'); return r; },
    examples: examples ? async () => examples : undefined,
  });
  return { client, sent, rows };
}
const messagesOf = (r: TransportRequest) => r.body.messages as Array<{ role: string; content: string }>;
const call = { userId: 'u', feature: 'publisher-copy', tier: 'cheap' as const, system: 's', user: 'Write it.', schema: SCHEMA, maxTokens: 50 };

async function feedbackRetry(): Promise<void> {
  const source = 'The Samson cost 39 pounds.';
  const h = harness([ok({ title: 'A $39 mic' }), ok({ title: 'A 39 pound mic' })]);
  const r = await h.client.generateJson<{ title: string }>({ ...call, check: (v) => figuresProblem(v.title, source) });
  assert.equal(r.value.title, 'A 39 pound mic');
  const m = messagesOf(h.sent[1]);
  assert.deepEqual(m.map((x) => x.role), ['user', 'assistant', 'user'], 'the retry is a follow-up turn');
  assert.equal(m[1].content, JSON.stringify({ title: 'A $39 mic' }), 'the model sees its own answer');
  assert.match(m[2].content, /you wrote \$ \(dollars\) but the speaker says pounds \(£\)/, 'and the specific problem');
  assert.deepEqual(h.rows.map((x) => x.counted), [false, true]);

  const twice = harness([ok({ title: 'A $39 mic' }), ok({ title: 'Still $39' })]);
  await assert.rejects(twice.client.generateJson<{ title: string }>({ ...call, check: (v) => figuresProblem(v.title, source) }), (e: unknown) => e instanceof LlmError && e.code === 'invalid-output');
  assert.equal(twice.sent.length, 2, 'one retry, then the caller falls back');

  const cut = harness([ok('{"title": "abc', 'max_tokens'), ok({ title: 'ok' })]);
  await cut.client.generateJson<{ title: string }>(call);
  const cm = messagesOf(cut.sent[1]);
  assert.equal(cm.length, 1, 'a cut-off answer is not echoed back');
  assert.match(cm[0].content, /^Write it\.\n\nYour previous answer was cut off/);

  assert.match(feedbackMessage('too long'), /^That answer has a problem: too long\nWrite the whole answer again in the same JSON format/);
  assert.equal(retryMessages('u', { text: 'x'.repeat(20_000), cutOff: false }, 'p').length, 1, 'a huge answer is not echoed');
  process.stdout.write('ok  a failed check is retried once with the answer and the problem as a follow-up turn\n');
}

async function preferWish(): Promise<void> {
  const prefer = (v: { title: string }) => (v.title.length > 5 ? `the title is ${v.title.length} characters` : null);
  const better = harness([ok({ title: 'much too long' }), ok({ title: 'short' })]);
  assert.equal((await better.client.generateJson<{ title: string }>({ ...call, prefer })).value.title, 'short');
  assert.match(messagesOf(better.sent[1])[2].content, /the title is 13 characters/);

  const same = harness([ok({ title: 'much too long' }), ok({ title: 'still too long' })]);
  assert.equal((await same.client.generateJson<{ title: string }>({ ...call, prefer })).value.title, 'still too long', 'a wish never makes the call fail');

  const broke = harness([ok({ title: 'much too long' }), ok('not json')]);
  assert.equal((await broke.client.generateJson<{ title: string }>({ ...call, prefer })).value.title, 'much too long', 'a broken retry keeps the first usable answer');
  assert.deepEqual(broke.rows.map((x) => x.counted), [false, true], 'only the answer used is counted');
  process.stdout.write('ok  a prefer wish is asked for again, never fails the call, counts once\n');
}

const POSTS: StyleCandidate[] = [
  { platform: 'x', by: 'creator', at: '2026-12-02', text: 'hot take: your room is the problem https://example.test/x' },
  { platform: 'x', by: 'creator', at: '2026-10-01', text: 'spent all day testing headphones' },
  { platform: 'x', by: 'creator', at: '2026-11-01', text: 'HOT TAKE: your room is the problem' },
  { platform: 'x', by: 'ai', at: '2026-12-10', text: 'In this video I review the best mics for creators.' },
  { platform: 'x', by: 'ai', at: '2026-12-11', rejected: true, text: 'Unlock studio audio now! #fyp' },
  { platform: 'tiktok', by: 'creator', at: '2026-12-12', text: 'ok the cheap ring light is actually good??' },
];

async function styleExamples(): Promise<void> {
  const x = pickStyleExamples(POSTS, { platform: 'x' });
  assert.deepEqual(x, ['hot take: your room is the problem', 'spent all day testing headphones', 'In this video I review the best mics for creators.'],
    'same platform, rejected out, creator first then newest, repeats and links out');
  assert.equal(pickStyleExamples(POSTS, {}).length, 3);
  assert.equal(pickStyleExamples(POSTS, {})[0], 'ok the cheap ring light is actually good??');
  const long = pickStyleExamples([{ platform: 'x', by: 'creator', at: 1, text: 'word '.repeat(300) }], { perChars: 100 });
  assert.ok(long[0].length <= 101 && long[0].endsWith('…'));
  assert.equal(pickStyleExamples(POSTS.map((p) => ({ ...p, text: 'x'.repeat(700) })), { perChars: 600, totalChars: 1000 }).length, 1, 'total cap');
  assert.equal(cleanExample('#ad Paid partnership with Acme: https://a.test\nmy words\n0:00 Intro\nMade with an AI avatar'), 'my words');
  assert.equal(styleExamplesBlock([]), '');
  assert.match(styleExamplesBlock(['a </post> b']), /<creator_posts>\n<post>\na  b\n<\/post>\n<\/creator_posts>$/);
  assert.equal(postTextOf('youtube', { title: 'T', description: 'D' }), 'T\nD');
  assert.equal(postTextOf('linkedin', { commentary: 'C' }), 'C');

  const w = harness([ok({ title: 'a' })], POSTS);
  await w.client.generateJson<{ title: string }>({ ...call, style: { platform: 'x' } });
  assert.match(messagesOf(w.sent[0])[0].content, /^Write it\.\n\nPosts the creator wrote before[\s\S]*hot take: your room is the problem/);
  const plain = harness([ok({ title: 'a' })], POSTS);
  await plain.client.generateJson<{ title: string }>({ ...call, feature: 'moment-score', style: {} });
  assert.equal(messagesOf(plain.sent[0])[0].content, 'Write it.', 'never for features that do not write for the creator');
  const none = harness([ok({ title: 'a' })], POSTS);
  await none.client.generateJson<{ title: string }>(call);
  assert.equal(messagesOf(none.sent[0])[0].content, 'Write it.', 'only when the call asks for style');
  process.stdout.write('ok  past posts picked (platform, not rejected, creator first, capped) and quoted into writing calls only\n');
}

function keywords(): void {
  const transcript = 'Priya: Welcome back, today I have got Marcus Lee. Marcus: Thanks. So the discount every year was the problem. '
    + 'I stopped the discount. Discounts kill small brands, Marcus said. Priya: And wholesale? Marcus: Wholesale is most of it, the discount hurt wholesale.';
  assert.ok(namesIn(transcript).has('marcus') && namesIn(transcript).has('priya'));
  const copy = { keyword: '', tags: [], title: '', description: 'new ep with marcus from northside roasters. we talk discounts and that one client' };
  assert.equal(topicKeyword(copy), 'marcus', 'copy alone: the old rule');
  assert.equal(topicKeyword(copy, { transcript }), 'discount', 'with the transcript: a topic noun, not a name');
  assert.equal(topicKeyword({ ...copy, keyword: 'coffee' }, { transcript }), 'coffee', 'the asked keyword wins');
  process.stdout.write('ok  SEO keyword: topic nouns by transcript frequency, names and stop words out\n');
}

function wishes(): void {
  const out = { titles: [{ index: 0, title: 'Introduction' }, { index: 1, title: 'Discount rule' }, { index: 2, title: 'Discount rule' }] };
  const cp = chapterProblem(out, [0, 1, 2, 3]);
  assert.equal(cp?.code, 'chapter-titles');
  const p = cp?.message ?? '';
  assert.match(p, /parts 3 have no title/);
  assert.match(p, /part 0 "Introduction" is generic/);
  assert.match(p, /parts 1 and 2 share the title/);
  assert.equal(chapterProblem({ titles: [{ index: 0, title: 'Why discounts kill brands' }] }, [0]), null);
  assert.equal(captionWish({ title: 't', caption: 'Short and fine.', hashtags: [] }), null);
  assert.match(captionWish({ title: 't', caption: 'word '.repeat(50), hashtags: [] })?.message ?? '', /at most 25 words/);
  assert.match(internalSourceProblem('It is in the description!')?.message ?? '', /the description/);
  assert.equal(internalSourceProblem('It is in the description!')?.code, 'internal-source');
  assert.match(internalSourceProblem('As mentioned in the video, yes')?.message ?? '', /as mentioned in/i);
  assert.equal(internalSourceProblem('It is the Samson Q2U, glad it helped!'), null);
  process.stdout.write('ok  chapter, caption and reply wishes name what to fix\n');
}

/** What the client logs when a check fails: fixed labels and numbers only, never the problem text (it quotes answers and transcripts). */
async function noFreeTextLogged(): Promise<void> {
  const logged: unknown[] = [];
  const warn = logger.warn;
  logger.warn = (_message, meta) => { logged.push(meta); };
  try {
    const secret = 'The Samson cost 39 pounds, said Jess at 12 Kirkstall Road.';
    const h = harness([ok({ title: 'A $39 mic at Kirkstall Road' }), ok('not json at all Kirkstall')]);
    await assert.rejects(h.client.generateJson<{ title: string }>({ ...call, check: (v) => figuresProblem(v.title, secret) }),
      (e: unknown) => e instanceof LlmError && e.message === 'The writing service gave an unusable answer (not-json).');
    const free = harness([ok({ title: 'x' }), ok({ title: 'y' })]);
    await free.client.generateJson<{ title: string }>({ ...call, prefer: (v) => (v.title === 'x' ? 'Kirkstall Road was quoted here' : null) });
    assert.ok(logged.length >= 3);
    for (const f of logged) {
      assert.deepEqual(Object.keys(f as object).sort(), ['attempt', 'code', 'feature', 'soft']);
      const v = f as { feature: string; code: string; attempt: number; soft: boolean };
      assert.match(v.code, /^[a-z][a-z0-9-]{0,39}$/);
      assert.match(v.feature, /^[a-z0-9-]*$/i);
      assert.ok(Number.isInteger(v.attempt) && typeof v.soft === 'boolean');
      assert.ok(!JSON.stringify(f).includes('Kirkstall') && !JSON.stringify(f).includes('39'));
    }
    assert.deepEqual(logged.map((f) => (f as { code: string }).code), ['figures', 'not-json', 'check']);
  } finally {
    logger.warn = warn;
  }
  assert.deepEqual(asProblem('free text'), { code: 'check', message: 'free text' });
  assert.equal(asProblem({ code: 'Has Spaces and "quotes"', message: 'm' })?.code, 'check', 'an odd code is never logged as given');
  assert.equal(checkLogFields('publisher copy "x"', 'BAD CODE', 0, false).code, 'check');
  process.stdout.write('ok  a failed check logs only its code, feature, attempt and soft flag\n');
}

async function main(): Promise<void> {
  await noFreeTextLogged();
  await feedbackRetry();
  await preferWish();
  await styleExamples();
  keywords();
  wishes();
}

main().catch((e: unknown) => { process.stderr.write(`FAIL ${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
