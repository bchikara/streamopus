import type { LlmClient } from '../client';
import type { MetadataOutput } from '../prompts';
import { writeMetadataWithAi } from '../../metadata/metadataAi';
import { writeClipCopy } from '../../publisher/copy';
import { writeWithAi } from '../../repurpose/aiWriter';
import { THREAD_SEPARATOR, X_POST_LIMIT } from '../../repurpose/starter';
import { errorItem, type EvalItem } from './item';
import { commonRules, hashtagRule, lengthRule, noHashtags, type RuleResult } from './rules';
import { fullText, type EvalTake } from './transcripts';
import { evalUserId } from './pastPosts';

/**
 * The writing outputs, produced by the app's own functions (the same calls,
 * prompts, models and limits as in production): titles and per-platform
 * copy (metadata), a clip's post (Publisher), show notes and an X thread
 * (repurpose).
 */

const base = (type: EvalItem['type'], t: EvalTake, context: string) => ({
  type, id: `${type}:${t.key}`, take: t.key, source: `${t.title}\n${fullText(t)}`, context, creator: `${t.kind}; voice: ${t.voice}`,
});

function renderMetadata(v: MetadataOutput): string {
  return [
    '**Titles**', ...v.titles.map((x) => `- ${x}`),
    `**Description**\n${v.description}`,
    `**Tags** ${v.tags.join(', ')}`, `**Hashtags** ${v.hashtags.join(' ')}`,
    `**YouTube title** ${v.youtube.title}`, `**YouTube description**\n${v.youtube.description}`,
    `**TikTok** ${v.tiktok.caption}`, `**Instagram**\n${v.instagram?.caption ?? ''}`, `**X** ${v.x?.post ?? ''}`,
    `**LinkedIn**\n${v.linkedin.post}`, `**Facebook** ${v.facebook?.title ?? ''}\n${v.facebook?.description ?? ''}`,
  ].join('\n\n');
}

function metadataRules(v: MetadataOutput, source: string): RuleResult[] {
  const all = [v.titles.join('\n'), v.description, v.youtube.title, v.youtube.description, v.tiktok.caption, v.instagram?.caption ?? '', v.x?.post ?? '', v.linkedin.post, v.facebook?.title ?? '', v.facebook?.description ?? ''].join('\n');
  return [
    { rule: '5 distinct titles', ok: new Set(v.titles.map((x) => x.toLowerCase())).size === 5 },
    { rule: 'titles under 70 chars', ok: v.titles.every((x) => x.length <= 70), detail: v.titles.map((x) => x.length).join(',') },
    lengthRule('YouTube title', v.youtube.title, 10, 70),
    lengthRule('TikTok caption', v.tiktok.caption, 20, 300), noHashtags('TikTok caption', v.tiktok.caption),
    lengthRule('Instagram caption', v.instagram?.caption ?? '', 40, 600), noHashtags('Instagram caption', v.instagram?.caption ?? ''),
    lengthRule('X post', v.x?.post ?? '', 20, 250), noHashtags('X post', v.x?.post ?? ''),
    lengthRule('LinkedIn post', v.linkedin.post, 600, 1200), noHashtags('LinkedIn post', v.linkedin.post),
    lengthRule('Facebook title', v.facebook?.title ?? '', 10, 100),
    { rule: '8-15 tags without #', ok: v.tags.length >= 8 && v.tags.length <= 15 && v.tags.every((x) => !x.startsWith('#')), detail: `${v.tags.length}` },
    ...hashtagRule('hashtags', v.hashtags, 3, 5),
    ...commonRules('all copy', all, source),
  ];
}

export async function metadataItems(llm: LlmClient, takes: EvalTake[]): Promise<EvalItem[]> {
  return Promise.all(takes.map(async (t) => {
    const b = base('metadata', t, 'Titles, description, tags and a version for YouTube, TikTok, Instagram, X, LinkedIn and Facebook for the full recording.');
    try {
      const r = await writeMetadataWithAi(llm, evalUserId(t.key), { takeName: t.title, language: 'en', text: fullText(t), chapterTitles: [] });
      return { ...b, ok: true, output: renderMetadata(r.value), rules: metadataRules(r.value, b.source) };
    } catch (e) { return errorItem(b, e); }
  }));
}

export async function clipCopyItems(llm: LlmClient, takes: EvalTake[]): Promise<EvalItem[]> {
  return Promise.all(takes.map(async (t) => {
    const m = t.moments[0];
    const detectorTitle = m.text.split(/[.?!]/)[0].slice(0, 60);
    const b = { ...base('clip-copy', t, 'The post for one short vertical clip (Shorts, Reels, TikTok): title, caption, hashtags.'), source: m.text };
    try {
      const r = await writeClipCopy(llm, evalUserId(t.key), { title: detectorTitle, transcript: m.text });
      const c = r.copy;
      const rules = [
        lengthRule('title', c.title, 10, 70), lengthRule('caption', c.caption, 20, 200), noHashtags('caption', c.caption),
        ...hashtagRule('hashtags', c.hashtags, 3, 5), ...commonRules('copy', `${c.title}\n${c.caption}`, m.text),
      ];
      return { ...b, ok: r.by === 'ai', note: r.note, output: `**Title** ${c.title}\n\n**Caption** ${c.caption}\n\n**Hashtags** ${c.hashtags.join(' ')}`, rules };
    } catch (e) { return errorItem(b, e); }
  }));
}

const repurposeInput = (t: EvalTake) => ({ userId: evalUserId(t.key), title: t.title, language: 'en', transcript: fullText(t), chapters: [], links: [] });

export async function showNotesItems(llm: LlmClient, takes: EvalTake[]): Promise<EvalItem[]> {
  return Promise.all(takes.map(async (t) => {
    const b = base('show-notes', t, 'Podcast-style show notes: summary, key takeaways, things mentioned.');
    try {
      const r = await writeWithAi(llm, 'show-notes', repurposeInput(t));
      const takeaways = (r.body.split('## Key takeaways')[1] ?? '').split('##')[0].split('\n').filter((l) => l.startsWith('- ')).length;
      const rules = [{ rule: '3-6 takeaways', ok: takeaways >= 3 && takeaways <= 6, detail: `${takeaways}` }, ...commonRules('notes', r.body.replace(/^# .*$/m, ''), b.source)];
      return { ...b, ok: true, output: r.body, rules };
    } catch (e) { return errorItem(b, e); }
  }));
}

export async function xThreadItems(llm: LlmClient, takes: EvalTake[]): Promise<EvalItem[]> {
  return Promise.all(takes.map(async (t) => {
    const b = base('x-thread', t, 'An X (Twitter) thread about the recording; the first post is the hook.');
    try {
      const r = await writeWithAi(llm, 'x-thread', repurposeInput(t));
      const posts = r.body.split(THREAD_SEPARATOR).map((p) => p.replace(/ \d+\/\d+$/, ''));
      const rules = [
        { rule: '5-9 posts', ok: posts.length >= 5 && posts.length <= 9, detail: `${posts.length}` },
        { rule: `each post under ${X_POST_LIMIT - 8} chars before the app's cut`, ok: !r.body.includes('…'), detail: posts.map((p) => p.length).join(',') },
        noHashtags('thread', r.body), ...commonRules('thread', posts.join('\n'), b.source),
      ];
      return { ...b, ok: true, output: posts.map((p, i) => `${i + 1}. ${p}`).join('\n\n'), rules };
    } catch (e) { return errorItem(b, e); }
  }));
}
