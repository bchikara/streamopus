/**
 * Post copy checks, comment mood and competitor input, pure (ana-seo-sentiment,
 * social-demographics-competitors).
 *
 *   run: npx tsx src/utils/__checks__/seo-sentiment.check.ts
 *
 * Asserts: the checklist per platform (lengths, keyword in title and first
 * line, hashtag ranges, YouTube tags and chapters, captions only when known);
 * the rules' fix passes more and never invents a longer description; a model
 * answer is held to the limits; sentiment of plain comments, negation,
 * questions and the Engager's categories; the mood line needs 5 comments;
 * channel input accepts ids, handles and YouTube links only (no other hosts,
 * ports or credentials); trend changes over 7 days skip hidden counts; the
 * daily units sum.
 */
import { fitFields, focusKeyword, hasKeyword, readCopy, rulesFix, scoreCopy, type SeoCopy } from '../seoRules';
import { asksQuestion, moodLine, readAiItem, sentimentOf } from '../sentimentRules';
import { changeOver, dailyUnits, parseChannelRef } from '../competitorRules';
import { fixCopy } from '../../services/seo/seoFix';
import type { LlmClient } from '../../services/llm/client';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => { if (!ok) failed++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`); };

const yt = (over: Partial<SeoCopy> = {}): SeoCopy => ({
  platform: 'youtube', title: 'Pricing a podcast sponsorship', description: 'We talk about sponsors.', tags: ['podcast sponsorship'], keyword: '',
  hasChapters: true, chaptersOn: false, captions: false, ...over,
});

function seo(): void {
  const r = scoreCopy(yt());
  const ok = (id: string) => r.checks.find((c) => c.id === id)?.ok;
  t('keyword from the first tag', r.keyword === 'podcast sponsorship');
  t('title in range and keyword in it', ok('title-length') === true && ok('keyword-title') === true);
  t('short description, no keyword line, no hashtags, few tags, chapters off, captions missing all fail',
    ok('text-length') === false && ok('keyword-first-line') === false && ok('hashtags') === false && ok('tags') === false && ok('chapters') === false && ok('captions') === false, JSON.stringify(r.checks.map((c) => [c.id, c.ok])));
  t('passed counts the passing lines', r.passed === 2 && r.total === 8, `${r.passed}/${r.total}`);
  t('captions unknown: no captions line', !scoreCopy(yt({ captions: null })).checks.some((c) => c.id === 'captions'));
  t('TikTok has no title or tags lines', scoreCopy({ ...yt(), platform: 'tiktok', title: '' }).checks.every((c) => !['title-length', 'tags', 'chapters'].includes(c.id)));
  t('X hashtags 1-2: three fail', scoreCopy({ ...yt(), platform: 'x', title: '', description: 'Sponsorship talk with friends today #a #b #c', tags: [] }).checks.find((c) => c.id === 'hashtags')?.ok === false);
  t('keyword match ignores case and plural', hasKeyword('Podcast Sponsorships explained', 'podcast sponsorship'));
  t('keyword from the title when no tags', focusKeyword({ keyword: '', tags: [], title: 'Mixing vocals: mixing tips', description: '' }) === 'mixing');

  const fixed = rulesFix(yt({ title: 'How we went from zero to a full calendar of sponsors in under a year without an agency at all' }));
  const after = scoreCopy({ ...yt(), ...fixed });
  t('rules fix: title cut under 70 at a word', fixed.title.length <= 70 && !/\s$/.test(fixed.title), fixed.title);
  t('rules fix: keyword put in the title and first line', hasKeyword(fixed.title, 'podcast sponsorship') && hasKeyword(fixed.description.split('\n')[0], 'podcast sponsorship'), fixed.description);
  t('rules fix: hashtag added, tags filled, chapters on', after.checks.find((c) => c.id === 'hashtags')?.ok === true && fixed.tags.length >= 2 && fixed.chaptersOn);
  t('rules fix passes more', after.passed > scoreCopy(yt()).passed, `${after.passed}`);
  const many = rulesFix({ ...yt(), platform: 'tiktok', title: '', description: 'podcast sponsorship tips #a #b #c #d #e #f #g #h' });
  t('rules fix trims hashtags to the most allowed', (many.description.match(/#/g) ?? []).length === 5, many.description);
  const fit = fitFields(yt(), { title: 'x'.repeat(300), description: 'y'.repeat(9000), tags: Array.from({ length: 40 }, (_, i) => `tag number ${i} ${'z'.repeat(20)}`), chaptersOn: false });
  t('a model answer is held to the limits', fit.title.length <= 100 && fit.description.length <= 5000 && fit.tags.length <= 15 && fit.tags.join(',').length <= 500);
  t('readCopy refuses an unknown platform and caps fields', readCopy({ platform: 'myspace' }) === null && (readCopy({ platform: 'x', description: 'a'.repeat(9000) })?.description.length ?? 0) === 6000);
}

async function fixPaths(): Promise<void> {
  const off: LlmClient = { available: false, generateJson: async () => { throw new Error('not called'); } };
  const r1 = await fixCopy(off, 'u', yt(), 'ai');
  t('no key: the rules fix', r1.by === 'rules' && r1.report.passed > 2);
  const bad: LlmClient = { available: true, generateJson: async <T>() => ({ value: { title: 'Hi', description: 'Hi', tags: [] } as T, model: 'm', inputTokens: 1, outputTokens: 1 }) };
  const r2 = await fixCopy(bad, 'u', yt(), 'ai');
  t('a model answer that passes fewer checks is not used', r2.by === 'rules' && Boolean(r2.note));
  const good: LlmClient = {
    available: true,
    generateJson: async <T>() => ({ value: { title: 'Podcast sponsorship: how we priced our first deal', description: `Podcast sponsorship pricing, step by step.\n\n${'We walk through rates, packages and how to pitch brands. '.repeat(5)}\n\n#podcasting`, tags: ['podcast sponsorship', 'podcast', 'sponsors', 'pricing', 'creator economy'] } as T, model: 'm', inputTokens: 1, outputTokens: 1 }),
  };
  const r3 = await fixCopy(good, 'u', yt({ chaptersOn: true, captions: true }), 'ai');
  t('a better model answer is used', r3.by === 'ai' && r3.report.passed === r3.report.total, `${r3.report.passed}/${r3.report.total}`);
}

function sentiment(): void {
  t('praise words read positive', sentimentOf('This was amazing, thank you so much') === 'positive');
  t('negation flips', sentimentOf('not good at all, really boring') === 'negative');
  t('a question is a question', sentimentOf('What mic do you use?') === 'question' && asksQuestion('how did you get started'));
  t('abuse category is negative whatever the words', sentimentOf('you are amazing idiot', 'abuse') === 'negative');
  t('spam with a ? is not a question', sentimentOf('free subs? check my channel', 'spam') !== 'question');
  t('plain text is neutral', sentimentOf('Watched this on the train') === 'neutral');
  t('mood needs 5 comments', moodLine({ positive: 3, neutral: 0, negative: 0, question: 0, total: 3 }).includes('too few'));
  t('mostly positive', moodLine({ positive: 6, neutral: 2, negative: 1, question: 1, total: 10 }) === 'Mostly positive.');
  t('AI items outside the batch are dropped', readAiItem({ n: 3, sentiment: 'positive' }, 2) === null && readAiItem({ n: 1, sentiment: 'nice' }, 2) === null && readAiItem({ n: 2, sentiment: 'negative' }, 2)?.i === 1);
}

function competitors(): void {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  t('a channel id', parseChannelRef(id)?.kind === 'id');
  t('a handle', parseChannelRef('@GoogleDevelopers')?.kind === 'handle');
  t('a channel link', JSON.stringify(parseChannelRef(`https://www.youtube.com/channel/${id}/videos`)) === JSON.stringify({ kind: 'id', id }));
  t('a handle link without scheme', parseChannelRef('youtube.com/@mkbhd') !== null);
  t('other hosts, ports, credentials, schemes refused', [
    `https://evil.example/channel/${id}`, `https://www.youtube.com:8080/channel/${id}`, `https://user:pw@www.youtube.com/channel/${id}`,
    `https://youtube.com.evil.example/@x`, `javascript:alert(1)`, `http://169.254.169.254/latest`, 'UC123', '@a', `${id}&key=x`, '', 42,
  ].every((v) => parseChannelRef(v) === null));
  const pts = [{ day: '2026-12-01', subscribers: 100, videos: 1, views: 10 }, { day: '2026-12-05', videos: 2, views: 20 }, { day: '2026-12-08', subscribers: 160, videos: 3, views: 40 }];
  t('7-day change from the reading 7 days back', changeOver(pts, 'subscribers', 7) === 60 && changeOver(pts, 'views', 7) === 30);
  t('hidden count never a change', changeOver([pts[1], { ...pts[2] }], 'subscribers', 7) === null);
  t('one reading: no change', changeOver([pts[0]], 'views', 7) === null);
  t('daily units for 11 channels', dailyUnits(11) === 1 + 11 + 3, String(dailyUnits(11)));
}

async function main(): Promise<void> {
  seo();
  await fixPaths();
  sentiment();
  competitors();
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL crashed  ${e.stack ?? e.message}\n`); })
  .finally(() => {
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
    process.exit(failed ? 1 : 0);
  });
