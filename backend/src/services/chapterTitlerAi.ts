import type { LlmClient } from './llm/client';
import { chapterTitlePrompt, type ChapterTitleOutput } from './llm/prompts';
import type { ChapterSegment } from './chapterDetectionService';
import { isGenericTitle, keyPhraseTitler, MAX_TITLE_CHARS, type ChapterTitler } from './chapterTitler';
import { logger } from '../utils/logger';

/**
 * Chapter titles from the language model (tracker ai-chapters), used when
 * ANTHROPIC_API_KEY is set. The model gets each chapter's own words (up to
 * PART_CHARS, never times) and names it in 2-6 words. Its answer is checked:
 * one title per part, none generic ("Introduction", "Part 2"), none repeated,
 * none too long; any title that fails, and every title if the call fails,
 * falls back to the transcript's key phrases (chapterTitler.ts), so chapters
 * are never held up by the model. The host's own mark names always win.
 */

const PART_CHARS = 1800;
const MAX_TOKENS = 1500;
const MAX_AI_TITLE_CHARS = 60;

const textOf = (s: ChapterSegment) => s.sentences.map((x) => x.text).join(' ').slice(0, PART_CHARS);

/** The model's titles as checked: per segment the title, or '' where the rule titler takes over. */
export function acceptTitles(out: ChapterTitleOutput, count: number): string[] {
  const got = new Array<string>(count).fill('');
  const seen = new Set<string>();
  for (const t of out.titles) {
    if (!Number.isInteger(t.index) || t.index < 0 || t.index >= count || got[t.index]) continue;
    const title = t.title.replace(/\s+/g, ' ').replace(/^["'“]+|["'”.]+$/g, '').trim();
    const key = title.toLowerCase();
    if (!title || title.length > MAX_AI_TITLE_CHARS || isGenericTitle(title) || seen.has(key)) continue;
    seen.add(key);
    got[t.index] = title;
  }
  return got;
}

export function aiChapterTitler(llm: LlmClient, userId: string, language = ''): ChapterTitler {
  return {
    name: 'llm-v1',
    async titles(segments) {
      const rules = await keyPhraseTitler.titles(segments);
      const ask = segments.map((s, i) => ({ s, i })).filter(({ s }) => !s.markLabel);
      if (!ask.length) return rules;
      try {
        const prompt = chapterTitlePrompt({ language, parts: ask.map(({ s, i }) => ({ index: i, text: textOf(s) })) });
        const r = await llm.generateJson<ChapterTitleOutput>({ userId, feature: 'chapter-titles', tier: 'cheap', effort: 'low', maxTokens: MAX_TOKENS, ...prompt });
        const ai = acceptTitles(r.value, segments.length);
        return segments.map((s, i) => (s.markLabel ? rules[i] : (ai[i] || rules[i]).slice(0, MAX_TITLE_CHARS)));
      } catch (e) {
        logger.warn('AI chapter titles failed; using the transcript titles', { error: (e as Error).message });
        return rules;
      }
    },
  };
}
