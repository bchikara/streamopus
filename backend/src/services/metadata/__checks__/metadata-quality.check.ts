// Titles, descriptions and tags per platform (tracker ai-metadata).
//
//   run (from backend/):  npx tsx src/services/metadata/__checks__/metadata-quality.check.ts
//
// Without AI: a starter draft from the take's own words (fixture takes),
// with title options that are specific and distinct, a description, tags, and
// copy for six platforms, each within its limit. With AI: whatever the model
// answers (too long, too many hashtags, wide characters on X) is fitted to
// every platform's limit, and the owner's edits are held to the same limits.
// Before/after (2026-12-10): without ANTHROPIC_API_KEY there was no draft at
// all (503); now a starter draft for 6 platforms (was 3: YouTube, TikTok,
// LinkedIn; added Instagram, X, Facebook); 0 fields over a limit in both modes.

import assert from 'node:assert/strict';
import { buildDraft, LIMITS, youtubeChapterList } from '../metadataDraft';
import { checkMetadataEdits } from '../metadataEdits';
import { starterMetadata, keyTerms } from '../metadataStarter';
import { toSentences } from '../../repurpose/transcriptFacts';
import { generateChapters } from '../../chapterGenerator';
import { isGenericTitle } from '../../chapterTitler';
import { xLength } from '../../social/lxRules';
import { chapterTake, clipTakes } from '../../__checks__/fixtures/aiQualityTakes';
import type { MetadataOutput } from '../../llm/prompts';

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try { await fn(); passed++; } catch (e) { failed++; process.stderr.write(`FAIL ${name}\n${(e as Error).message}\n`); }
}

type Fields = ReturnType<typeof buildDraft>;

/** Every field against its platform's limit; the list of what is over. */
function overLimits(d: Fields): string[] {
  const p = d.platforms;
  const over: string[] = [];
  const test = (name: string, ok: boolean) => { if (!ok) over.push(name); };
  test('titles', d.titles.every((t) => t.length <= LIMITS.title));
  test('description', d.description.length <= LIMITS.description);
  test('youtube.title', p.youtube.title.length <= LIMITS.youtubeTitle);
  test('youtube.description', p.youtube.description.length <= LIMITS.youtubeDescription);
  test('youtube.tags', p.youtube.tags.reduce((n, t, i) => n + t.length + (t.includes(' ') ? 2 : 0) + (i ? 1 : 0), 0) <= LIMITS.youtubeTagsTotal);
  test('tiktok', p.tiktok.caption.length <= LIMITS.tiktokCaption);
  test('linkedin', p.linkedin.post.length <= LIMITS.linkedinPost);
  test('instagram', p.instagram.caption.length <= LIMITS.instagramCaption && (p.instagram.caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length <= LIMITS.instagramHashtags);
  test('x', xLength(p.x.post) <= LIMITS.xPost);
  test('facebook', p.facebook.title.length <= LIMITS.facebookTitle && p.facebook.description.length <= LIMITS.facebookDescription);
  return over;
}

async function main(): Promise<void> {
  const take = chapterTake(['sourdough', 'pricing', 'hiring', 'marketing', 'equipment'], 21);
  const { chapters } = await generateChapters(take.words, take.duration);
  const sentences = toSentences(take.words);
  const out = starterMetadata({ takeName: 'Take 3', sentences, chapters });
  const draft = buildDraft(out, chapters, take.duration);
  process.stdout.write(`starter titles: ${draft.titles.join(' | ')}\ntags: ${draft.tags.join(', ')}\nx: ${draft.platforms.x.post}\n`);

  await check('without AI: specific, distinct title options and a description', () => {
    assert.ok(draft.titles.length >= 3, draft.titles.join(' | '));
    assert.equal(new Set(draft.titles.map((t) => t.toLowerCase())).size, draft.titles.length);
    for (const t of draft.titles) assert.ok(!isGenericTitle(t) && t.length <= 70, t);
    assert.ok(!draft.titles.includes('Take 3'), 'a generic take name is not a title');
    assert.ok(draft.description.length > 80);
  });
  await check('without AI: tags are the take\'s own subject words', () => {
    const terms = keyTerms(sentences, 12);
    assert.ok(terms.length >= 5);
    assert.ok(draft.tags.some((t) => /sourdough|starter|price|pricing|oven|mixer|hire/.test(t)), draft.tags.join(','));
  });
  await check('without AI: every one of six platforms has copy, within its limit', () => {
    const p = draft.platforms;
    for (const [name, v] of Object.entries({ yt: p.youtube.title, ytd: p.youtube.description, tt: p.tiktok.caption, li: p.linkedin.post, ig: p.instagram.caption, x: p.x.post, fbt: p.facebook.title, fbd: p.facebook.description })) assert.ok(v.trim(), name);
    assert.deepEqual(overLimits(draft), []);
  });
  await check('the YouTube description ends with chapters YouTube accepts', () => {
    assert.ok(draft.chaptersIncluded);
    const lines = draft.platforms.youtube.description.split('Chapters\n')[1].split('\n');
    assert.ok(lines[0].startsWith('0:00 '));
    assert.equal(lines.length, youtubeChapterList(chapters, take.duration).length);
  });
  await check('with AI: an answer over every limit is fitted to every limit', () => {
    const long = (n: number) => 'word '.repeat(n).trim();
    const wild: MetadataOutput = {
      titles: [long(60), long(60), 'Short one'], description: long(2000), tags: Array.from({ length: 40 }, (_, i) => `tag number ${i}`),
      hashtags: Array.from({ length: 40 }, (_, i) => `#tag${i}`), youtube: { title: long(50), description: long(2000) },
      tiktok: { caption: long(900) }, linkedin: { post: long(1200) }, instagram: { caption: long(900) },
      x: { post: '漢字'.repeat(200) }, facebook: { title: long(100), description: long(2000) },
    };
    assert.deepEqual(overLimits(buildDraft(wild, chapters)), []);
  });
  await check('an older answer without the new platforms still fills them', () => {
    const { instagram: _i, x: _x, facebook: _f, ...old } = out;
    const d = buildDraft(old, []);
    assert.ok(d.platforms.instagram.caption && d.platforms.x.post && d.platforms.facebook.title);
  });
  await check('edits are held to the same limits (X weighted, Instagram hashtags)', () => {
    assert.equal(checkMetadataEdits({ platforms: { x: { post: '漢'.repeat(141) } } }).ok, false);
    assert.equal(checkMetadataEdits({ platforms: { x: { post: 'a'.repeat(280) } } }).ok, true);
    assert.equal(checkMetadataEdits({ platforms: { instagram: { caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') } } }).ok, false);
    assert.equal(checkMetadataEdits({ platforms: { facebook: { title: 'x'.repeat(256) } } }).ok, false);
  });
  await check('a short solo take still gets a usable draft', () => {
    const t = clipTakes()[0];
    const d = buildDraft(starterMetadata({ takeName: 'How I plan my week', sentences: toSentences(t.words), chapters: [] }), []);
    assert.equal(d.titles[0], 'How I plan my week');
    assert.deepEqual(overLimits(d), []);
    assert.equal(d.chaptersIncluded, false);
  });

  process.stdout.write(`metadata-quality: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main();
