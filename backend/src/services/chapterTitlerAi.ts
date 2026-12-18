import type { LlmClient } from './llm/client';
import type { CheckProblem } from './llm/types';
import { chapterTitlePrompt, type ChapterTitleOutput } from './llm/prompts';
import type { ChapterSegment } from './chapterDetectionService';
import { isGenericTitle, keyPhraseTitler, MAX_TITLE_CHARS, type ChapterTitler } from './chapterTitler';
import { logger } from '../utils/logger';

/**
 * Chapter titles from the language model (tracker ai-chapters), used when
 * ANTHROPIC_API_KEY is set. The model gets each chapter's own words (up to
 * PART_CHARS, never times) and names it in 2-6 words. Its answer is checked:
 * one title per part, none generic ("Introduction", "Part 2"), none repeated,
 * none too long; an answer with such titles is asked for once more with what
 * was wrong (chapterProblem, a JsonCall `prefer`), then any title that still fails, and every title if the call fails,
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

/**
 * What the client's retry should tell the model about titles that would be
 * thrown away (llm/retryFeedback.ts): parts missing, generic, repeated, too
 * long, or outside 2-6 words. Null when every asked part has a usable title.
 */
export function chapterProblem(out: ChapterTitleOutput, asked: readonly number[]): CheckProblem | null {
  const notes: string[] = [];
  const seen = new Map<string, number>();
  const byIndex = new Map(out.titles.map((t) => [t.index, t.title.replace(/\s+/g, ' ').trim()]));
  const missing = asked.filter((i) => !byIndex.get(i));
  if (missing.length) notes.push(`parts ${missing.join(', ')} have no title`);
  for (const i of asked) {
    const title = byIndex.get(i);
    if (!title) continue;
    const words = title.split(' ').length;
    if (isGenericTitle(title)) notes.push(`part ${i} "${title}" is generic: name what that part says`);
    else if (title.length > MAX_AI_TITLE_CHARS || words > 6 || words < 2) notes.push(`part ${i} "${title}" must be 2 to 6 words`);
    const key = title.toLowerCase();
    if (seen.has(key)) notes.push(`parts ${seen.get(key)} and ${i} share the title "${title}": make each distinct`);
    else seen.set(key, i);
  }
  return notes.length ? { code: 'chapter-titles', message: `${notes.join('; ')}.` } : null;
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
        const asked = ask.map(({ i }) => i);
        const r = await llm.generateJson<ChapterTitleOutput>({
          userId, feature: 'chapter-titles', tier: 'cheap', effort: 'low', maxTokens: MAX_TOKENS, ...prompt, prefer: (v) => chapterProblem(v, asked),
        });
        const ai = acceptTitles(r.value, segments.length);
        return segments.map((s, i) => (s.markLabel ? rules[i] : (ai[i] || rules[i]).slice(0, MAX_TITLE_CHARS)));
      } catch (e) {
        logger.warn('AI chapter titles failed; using the transcript titles', { error: (e as Error).message });
        return rules;
      }
    },
  };
}
