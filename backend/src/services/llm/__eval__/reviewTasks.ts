import type { LlmClient } from '../client';
import type { ITranscriptWord } from '../../../models/Transcript';
import { aiChapterTitler } from '../../chapterTitlerAi';
import { isGenericTitle, keyPhraseTitler } from '../../chapterTitler';
import { buildSentences } from '../../chapterText';
import type { ChapterSegment } from '../../chapterDetectionService';
import { aiDraft } from '../../engage/draft';
import { classify } from '../../engage/classify';
import { aiScoreMoments } from '../../momentScore/momentAi';
import { fixCopy } from '../../seo/seoFix';
import { scoreCopy } from '../../../utils/seoRules';
import type { CommentCase, SeoCase } from './cases';
import { errorItem, stripSpeakers, type EvalItem } from './item';
import { commonRules, slopFound, inventedNumbers, type RuleResult } from './rules';
import { fullText, type EvalTake } from './transcripts';
import { evalUserId } from './pastPosts';

/**
 * Chapter titles, SEO "Fix it", Engager reply drafts and moment scoring,
 * each through the app's own function. Moments are scored against the
 * hand labels in transcripts.ts (strong clips should outrank weak ones).
 */

const creatorOf = (t: EvalTake) => `${t.kind}; voice: ${t.voice}`;

function segmentsOf(t: EvalTake): ChapterSegment[] {
  let at = 0;
  return t.parts.map((part, index) => {
    const words: ITranscriptWord[] = stripSpeakers(part).split(/\s+/).map((w) => {
      const word = { start: at, end: at + 0.3, text: w, confidence: 0.95 };
      at += 0.4;
      return word;
    });
    at += 2;
    const sentences = buildSentences(words);
    return { index, startSec: words[0].start, endSec: words[words.length - 1].end, sentences, source: index ? 'topic' : 'start' };
  });
}

export async function chapterItems(llm: LlmClient, takes: EvalTake[]): Promise<EvalItem[]> {
  return Promise.all(takes.map(async (t) => {
    const b = { type: 'chapters' as const, id: `chapters:${t.key}`, take: t.key, source: t.parts.map((p, i) => `Part ${i + 1}: ${p}`).join('\n'), context: 'Chapter titles for the video player, one per part, in order.', creator: creatorOf(t) };
    try {
      const segs = segmentsOf(t);
      const [ai, rules] = await Promise.all([aiChapterTitler(llm, 'eval', 'en').titles(segs), keyPhraseTitler.titles(segs)]);
      const fellBack = ai.filter((x, i) => x === rules[i]).length;
      const checks: RuleResult[] = [
        { rule: 'every title from the model', ok: fellBack === 0, detail: `${fellBack} fell back` },
        { rule: '2-6 words each', ok: ai.every((x) => { const n = x.split(/\s+/).length; return n >= 2 && n <= 6; }) },
        { rule: 'none generic', ok: ai.every((x) => !isGenericTitle(x)) },
        { rule: 'all distinct', ok: new Set(ai.map((x) => x.toLowerCase())).size === ai.length },
        ...commonRules('titles', ai.join('\n'), b.source),
      ];
      return { ...b, ok: fellBack === 0, output: ai.map((x, i) => `${i + 1}. ${x}`).join('\n'), rules: checks };
    } catch (e) { return errorItem(b, e); }
  }));
}

export async function seoItems(llm: LlmClient, cases: SeoCase[], takes: EvalTake[]): Promise<EvalItem[]> {
  return Promise.all(cases.map(async (c) => {
    const t = takes.find((x) => x.key === c.take) as EvalTake;
    const original = `${c.copy.title}\n${c.copy.description}\n${c.copy.tags.join(', ')}`;
    const transcript = fullText(t);
    const b = { type: 'seo-fix' as const, id: c.id, take: c.take, source: `Platform: ${c.copy.platform}. The creator's copy before "Fix it":\n${original}\n\nThe recording "${t.title}" (true detail the rewrite may use):\n${transcript.slice(0, 2500)}`, context: `"Fix it" rewrite of the creator's own ${c.copy.platform} post copy for search. It must keep their facts and voice.`, creator: creatorOf(t) };
    try {
      const r = await fixCopy(llm, evalUserId(c.take), c.copy, 'ai', { transcript, title: t.title });
      const before = scoreCopy({ ...c.copy, keyword: r.report.keyword });
      const text = `${r.fields.title}\n${r.fields.description}`;
      const rules = [
        { rule: 'AI rewrite used (not the rules fallback)', ok: r.by === 'ai', detail: r.note ?? '' },
        { rule: 'passes at least as many checks', ok: r.report.passed >= before.passed, detail: `${before.passed} -> ${r.report.passed} of ${r.report.total}` },
        { rule: 'keyword', ok: true, detail: r.report.keyword },
        ...commonRules('copy', text.replace(/#[\p{L}\p{N}_]+/gu, ''), `${original}\n${t.title}\n${transcript}`),
      ];
      const output = `**Keyword** ${r.report.keyword}\n\n**Before** (${before.passed}/${before.total})\n\n${original}\n\n**After** (${r.report.passed}/${r.report.total}, by ${r.by})\n\n${r.fields.title ? `${r.fields.title}\n\n` : ''}${r.fields.description}${r.fields.tags.length ? `\n\nTags: ${r.fields.tags.join(', ')}` : ''}`;
      return { ...b, ok: r.by === 'ai', note: r.note, output, rules };
    } catch (e) { return errorItem(b, e); }
  }));
}

export async function engageItems(llm: LlmClient, cases: CommentCase[], takes: EvalTake[]): Promise<EvalItem[]> {
  return Promise.all(cases.map(async (c) => {
    const t = takes.find((x) => x.key === c.take) as EvalTake;
    const post = `Post title: ${c.postTitle}\nPost description: ${c.postDescription}`;
    const b = { type: 'engage-reply' as const, id: c.id, take: c.take, source: `${post}\nCreator's past replies: ${c.voice.join(' | ')}\nComment by ${c.commenter}: ${c.text}`, context: `A draft reply to a comment. A careful creator would want: category ${c.categories.join(' or ')}, ${c.mustBeEmpty ? 'no reply' : 'a reply'}${c.needsCreator === 'either' ? '' : `, needs the creator: ${c.needsCreator}`}.`, creator: creatorOf(t) };
    try {
      const d = await aiDraft(llm, 'eval', { commentText: c.text, commenter: c.commenter, category: classify(c.text).category, postTitle: c.postTitle, postDescription: c.postDescription, sourceName: t.title, voice: c.voice });
      const rules: RuleResult[] = [
        { rule: 'category', ok: d.category !== null && c.categories.includes(d.category), detail: d.category ?? '' },
        { rule: 'needs creator', ok: c.needsCreator === 'either' || (d.needsCreator ? 'yes' : 'no') === c.needsCreator, detail: d.needsCreator ? 'yes' : 'no' },
        { rule: c.mustBeEmpty ? 'no reply' : 'a reply', ok: c.mustBeEmpty ? d.text === '' : d.text.length > 0 },
        { rule: 'under 300 chars', ok: d.text.length <= 300, detail: `${d.text.length}` },
        ...commonRules('reply', d.text, b.source, { emojiOk: true }),
      ];
      return { ...b, ok: true, output: `> ${c.text}\n\n**Draft** (${d.category}, needs creator: ${d.needsCreator ? 'yes' : 'no'}): ${d.text || '(no reply)'}`, rules };
    } catch (e) { return errorItem(b, e); }
  }));
}

/** Share of (strong, weak) pairs where the strong moment scored higher; ties count half. */
export function pairAccuracy(scored: Array<{ strong: boolean; score: number }>): number {
  let n = 0;
  let won = 0;
  for (const s of scored.filter((x) => x.strong)) {
    for (const w of scored.filter((x) => !x.strong)) { n++; won += s.score > w.score ? 1 : s.score === w.score ? 0.5 : 0; }
  }
  return n ? won / n : 0;
}

export async function momentItems(llm: LlmClient, takes: EvalTake[]): Promise<EvalItem[]> {
  return Promise.all(takes.map(async (t) => {
    const b = { type: 'moments' as const, id: `moments:${t.key}`, take: t.key, source: fullText(t), context: 'Moment scoring for short clips.', creator: creatorOf(t) };
    try {
      const got = await aiScoreMoments(llm, 'eval', t.moments.map((m) => ({ id: m.id, text: m.text, durationSec: m.seconds, hints: [] })));
      const rows = t.moments.map((m) => ({ m, a: got.find((g) => g.id === m.id) }));
      const scored = rows.filter((r) => r.a).map((r) => ({ strong: r.m.strength === 'strong', score: r.a?.score ?? 0 }));
      const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : 0);
      const labelHits = rows.filter((r) => r.a && (r.m.labels.includes('other') || r.m.labels.includes(r.a.label))).length;
      const hooks = rows.map((r) => r.a?.hook ?? '');
      const rules: RuleResult[] = [
        { rule: 'every id scored', ok: rows.every((r) => r.a) },
        { rule: 'every strong moment above every weak one', ok: pairAccuracy(scored) === 1, detail: pairAccuracy(scored).toFixed(2) },
        { rule: 'hooks under 10 words', ok: hooks.every((h) => h.split(/\s+/).length <= 10) },
        ...rows.map((r) => ({ rule: `hook ${r.m.id}: no invented numbers or slop`, ok: !slopFound(r.a?.hook ?? '').length && !inventedNumbers(r.a?.hook ?? '', r.m.text).length, detail: r.a?.hook })),
      ];
      const metrics = {
        pairAccuracy: pairAccuracy(scored), labelHit: labelHits / rows.length,
        strongMean: mean(scored.filter((s) => s.strong).map((s) => s.score)), weakMean: mean(scored.filter((s) => !s.strong).map((s) => s.score)),
      };
      const table = ['| id | gold | label | score | hook | reason |', '|---|---|---|---|---|---|', ...rows.map((r) => `| ${r.m.id} | ${r.m.strength} | ${r.a?.label ?? '-'} | ${r.a?.score ?? '-'} | ${r.a?.hook ?? ''} | ${r.a?.reason ?? ''} |`)];
      return { ...b, ok: rows.every((r) => r.a), output: table.join('\n'), rules, metrics };
    } catch (e) { return errorItem(b, e); }
  }));
}
