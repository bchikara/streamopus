// Standalone check for show notes, blog, newsletter and posts (services/repurpose/), no database, no network.
//
//   run (from backend/):  npx tsx src/services/repurpose/__checks__/repurpose.check.ts
//
// Asserts: sentences and key sentences from timed words; links said or
// written are found once with their time (emails ignored); every starter
// draft is built without AI from the transcript, chapters and links (posts
// within 280 characters, numbered); show notes Markdown becomes the simple
// HTML podcast feeds take; the light version history; the AI writer with a
// fake transport adds the real chapters and links itself, and with no key
// throws 'unavailable' without sending anything.

import assert from 'node:assert/strict';
import { createLlmClient } from '../../llm/client';
import { LlmError, LLM_MODELS, type TransportRequest, type TransportResponse } from '../../llm/types';
import { writeWithAi, type AiInput } from '../aiWriter';
import { markdownToNotesHtml, nextVersions, VERSION_FOLD_MS } from '../episodeNotes';
import { starterDraft, THREAD_SEPARATOR, X_POST_LIMIT, type RepurposeFacts } from '../starter';
import { extractLinks, keySentences, sentencesIn, toSentences, type TimedWord } from '../transcriptFacts';

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed++;
  process.stdout.write(`  ok  ${name}\n`);
}

function timed(text: string, from = 0, step = 0.4): TimedWord[] {
  return text.split(' ').map((w, i) => ({ start: Math.round((from + i * step) * 100) / 100, text: w }));
}

const SPEECH = [
  'Welcome back to the show, today we talk about sourdough bread baking at home.',
  'Sourdough bread needs a healthy starter, flour, water and salt, and a lot of patience.',
  'You can read the full recipe at breadclub.com/sourdough after the episode.',
  'Feeding the starter twice a day keeps the sourdough starter strong and bubbly.',
  'Then we moved on to ovens.',
  'A dutch oven traps steam so the bread crust gets crisp and the oven spring is big.',
  'My friend sells dutch oven covers at ovenhero dot io and they are great.',
  'Email me at host@breadclub.com with your bread questions.',
  'Preheat the dutch oven for forty five minutes before the bread goes in.',
].join(' ');
const WORDS = timed(SPEECH);
const SENTENCES = toSentences(WORDS);
const CHAPTERS = [{ start: 0, title: 'Sourdough starter' }, { start: 28, title: 'Dutch ovens' }];

async function pureChecks(): Promise<void> {
  await check('sentences split on stops with their start times', () => {
    assert.equal(SENTENCES.length, 9);
    assert.equal(SENTENCES[0].start, 0);
    assert.ok(SENTENCES[1].start > SENTENCES[0].start);
    assert.equal(toSentences(timed(Array.from({ length: 100 }, () => 'word').join(' '))).length, 3, 'no stops: cut every 45 words');
  });
  await check('key sentences are scored and kept in spoken order', () => {
    const top = keySentences(SENTENCES, 3);
    assert.equal(top.length, 3);
    assert.ok(top.every((s, i) => i === 0 || s.start > top[i - 1].start));
    assert.ok(!top.some((s) => s.text === 'Then we moved on to ovens.'), 'a short linking line is never a key sentence');
    const late = sentencesIn(SENTENCES, 28, Infinity, 1)[0];
    assert.ok(late && late.start >= 28 && /oven/i.test(late.text));
  });
  await check('links: written and spoken, once each, with time; emails ignored', () => {
    const links = extractLinks(WORDS);
    assert.deepEqual(links.map((l) => l.label), ['breadclub.com/sourdough', 'ovenhero.io']);
    assert.equal(links[0].url, 'https://breadclub.com/sourdough');
    assert.ok(links[1].at > links[0].at);
    assert.deepEqual(extractLinks(timed('See https://www.Example.org/a?b=1, or e.g. version 1.2.3 today.')).map((l) => l.url), ['https://www.Example.org/a?b=1']);
  });
}

const FACTS: RepurposeFacts = { title: 'Bread at home', sentences: SENTENCES, chapters: CHAPTERS, links: extractLinks(WORDS) };

async function starterChecks(): Promise<void> {
  await check('starter show notes: summary, chapters with timestamps, links', () => {
    const md = starterDraft('show-notes', FACTS);
    assert.match(md, /^# Bread at home\n\n## Summary\n\n\S/);
    assert.match(md, /## Chapters\n\n- 0:00 Sourdough starter\n- 0:28 Dutch ovens/);
    assert.match(md, /## Links mentioned\n\n- \[breadclub\.com\/sourdough\]\(https:\/\/breadclub\.com\/sourdough\) \(mentioned at 0:\d\d\)/);
    assert.ok(!/host@breadclub/.test(md.split('## Links')[1]));
    const noChapters = starterDraft('show-notes', { ...FACTS, chapters: [{ start: 0, title: 'Only one' }], links: [] });
    assert.ok(!noChapters.includes('## Chapters') && !noChapters.includes('## Links'), 'one chapter or no links: section left out');
  });
  await check('starter blog: a section per chapter in the speaker\'s words', () => {
    const md = starterDraft('blog', FACTS);
    assert.match(md, /## Sourdough starter\n\n[^#]*sourdough/i);
    assert.match(md, /## Dutch ovens\n\n[^#]*oven/i);
  });
  await check('starter newsletter and LinkedIn', () => {
    assert.match(starterDraft('newsletter', FACTS), /^Subject: Bread at home\n\nHi there,[\s\S]*- Dutch ovens[\s\S]*https:\/\/ovenhero\.io/);
    const li = starterDraft('linkedin', FACTS);
    assert.ok(li.length <= 3000 && li.includes('- Sourdough starter'));
  });
  await check('starter X thread: numbered posts within 280 characters', () => {
    const long: RepurposeFacts = { ...FACTS, title: 'T'.repeat(400) };
    const posts = starterDraft('x-thread', long).split(THREAD_SEPARATOR);
    assert.equal(posts.length, 4);
    posts.forEach((p, i) => { assert.ok(p.length <= X_POST_LIMIT, `post ${i + 1} is ${p.length}`); assert.ok(p.endsWith(` ${i + 1}/4`)); });
  });
}

async function notesChecks(): Promise<void> {
  await check('show notes Markdown -> simple feed HTML (title dropped, lists, links, no script)', () => {
    const html = markdownToNotesHtml('# Title\n\n## Summary\n\nTwo **bold** lines\nhere <script>x</script>\n\n- [a.com](https://a.com) (at 1:00)\n- b');
    assert.equal(html, '<p><strong>Summary</strong></p><p>Two <strong>bold</strong> lines<br/>here &lt;script&gt;x&lt;/script&gt;</p><ul><li><a href="https://a.com">a.com</a> (at 1:00)</li><li>b</li></ul>');
    assert.ok(markdownToNotesHtml(Array.from({ length: 3000 }, (_x, i) => `Paragraph ${i} with some words.`).join('\n\n')).length <= 20_000);
  });
  await check('versions: Cue text kept, owner saves folded within 10 minutes, capped at 10', () => {
    const t0 = new Date('2026-11-27T10:00:00Z');
    const after = (ms: number) => new Date(t0.getTime() + ms);
    const v1 = nextVersions({ body: 'ai text', source: 'ai', updatedAt: t0, versions: [] }, after(1000));
    assert.equal(v1.length, 1);
    assert.equal(nextVersions({ body: 'mine', source: 'owner', updatedAt: after(2000), versions: v1 }, after(60_000)).length, 1, 'folded');
    assert.equal(nextVersions({ body: 'mine', source: 'owner', updatedAt: after(2000), versions: v1 }, after(VERSION_FOLD_MS + 5000)).length, 2);
    let many = v1;
    for (let i = 0; i < 15; i++) many = nextVersions({ body: `b${i}`, source: 'starter', updatedAt: t0, versions: many }, t0);
    assert.equal(many.length, 10);
    assert.equal(nextVersions({ body: '  ', source: 'ai', updatedAt: t0, versions: [] }, t0).length, 0, 'empty text is not kept');
  });
}

const reply = (value: unknown): TransportResponse => ({
  status: 200,
  body: { model: LLM_MODELS.default, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(value) }], usage: { input_tokens: 500, output_tokens: 100 } },
});
const AI_INPUT: AiInput = { userId: '000000000000000000000001', title: 'Bread at home', language: 'en', transcript: SPEECH, chapters: CHAPTERS, links: FACTS.links };

async function aiChecks(): Promise<void> {
  await check('AI show notes: model text plus the real chapters and links', async () => {
    const sent: TransportRequest[] = [];
    const llm = createLlmClient({ apiKey: 'test', transport: async (r) => { sent.push(r); return reply({ summary: 'About bread.', takeaways: ['Feed it', 'Keep it warm', 'Bake it hot'], resources: ['Flour Water Salt Yeast'] }); }, meter: { record: async () => undefined } });
    const d = await writeWithAi(llm, 'show-notes', AI_INPUT);
    assert.equal(sent.length, 1);
    assert.equal(d.transcriptMode, 'full');
    assert.match(d.body, /## Summary\n\nAbout bread\.\n\n## Key takeaways\n\n- Feed it\n- Keep it warm\n- Bake it hot\n\n## Chapters\n\n- 0:00 Sourdough starter/);
    assert.match(d.body, /## Links mentioned[\s\S]*ovenhero\.io[\s\S]*## Mentioned\n\n- Flour Water Salt Yeast/);
    const user = String((sent[0].body.messages as Array<{ content: string }>)[0].content);
    assert.ok(user.includes('"Dutch ovens"') && user.includes('<transcript>'));
  });
  await check('AI X thread is numbered and cut to 280', async () => {
    const llm = createLlmClient({ apiKey: 'test', transport: async () => reply({ posts: ['x'.repeat(400), 'second'] }), meter: { record: async () => undefined } });
    const posts = (await writeWithAi(llm, 'x-thread', AI_INPUT)).body.split(THREAD_SEPARATOR);
    assert.equal(posts.length, 2);
    assert.ok(posts[0].length <= X_POST_LIMIT && posts[0].endsWith(' 1/2') && posts[1] === 'second 2/2');
  });
  await check('no key: unavailable, nothing sent', async () => {
    let calls = 0;
    const llm = createLlmClient({ apiKey: '', transport: async () => { calls++; return reply({}); }, meter: { record: async () => undefined } });
    await assert.rejects(writeWithAi(llm, 'blog', AI_INPUT), (e: unknown) => e instanceof LlmError && e.code === 'unavailable');
    assert.equal(calls, 0);
  });
}

async function main(): Promise<void> {
  await pureChecks();
  await starterChecks();
  await notesChecks();
  await aiChecks();
  process.stdout.write(`repurpose: ${passed} passed\n`);
}

main().catch((e: unknown) => { process.stderr.write(`FAIL ${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
