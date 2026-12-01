import type { LlmClient } from '../llm/client';
import { objectSchema, stringList, stringSchema } from '../llm/jsonSchema';
import type { Prompt } from '../llm/prompts';
import { logger } from '../../utils/logger';
import { fitText, hashtagsFrom, ruleCopy, type ClipCopy } from './rules';

/**
 * The words of a clip's post: written by the AI provider (services/llm) when
 * it is set up, else by the built-in rules (title, first sentence, hashtags
 * from the words said). An AI failure falls back to the rules and says so.
 */

const MAX_TOKENS = 800;
const TRANSCRIPT_CHARS = 6000;

interface AiCopy { title: string; caption: string; hashtags: string[] }

const SYSTEM = [
  'You write the post for one short clip cut from a creator\'s recording: a title, a caption and hashtags.',
  'Base everything only on what the clip\'s transcript says. Never invent guests, numbers, results or links.',
  'Write in the language the clip is in. Match the speaker\'s tone. A specific hook, no clickbait the clip does not keep.',
  'Do not use the words "delve", "unlock", "game-changer" or "dive into". No emoji.',
].join('\n');

export function clipCopyPrompt(title: string, transcript: string): Prompt {
  return {
    system: SYSTEM,
    user: `The clip is titled "${title}". Its transcript:\n\n<transcript>\n${transcript.slice(0, TRANSCRIPT_CHARS)}\n</transcript>`,
    schema: objectSchema({
      title: stringSchema('A title under 70 characters'),
      caption: stringSchema('A caption under 200 characters, without hashtags'),
      hashtags: stringList('3 to 5 hashtags, each starting with #'),
    }),
  };
}

const cleanTags = (list: string[]): string[] => {
  const seen = new Set<string>();
  return list.map((t) => t.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')).filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, 5).map((t) => `#${t}`);
};

export async function writeClipCopy(llm: LlmClient | null, userId: string, clip: { title: string; transcript: string }): Promise<{ copy: ClipCopy; by: 'ai' | 'rules'; note?: string }> {
  if (!llm?.available) return { copy: ruleCopy(clip.title, clip.transcript), by: 'rules' };
  try {
    const r = await llm.generateJson<AiCopy>({
      userId, feature: 'publisher-copy', tier: 'cheap', effort: 'low', maxTokens: MAX_TOKENS, ...clipCopyPrompt(clip.title, clip.transcript),
      check: (v) => (v.title.trim() ? null : 'no title'),
    });
    const tags = cleanTags(r.value.hashtags);
    return { copy: { title: fitText(r.value.title, 90), caption: fitText(r.value.caption, 220), hashtags: tags.length ? tags : hashtagsFrom(clip.transcript) }, by: 'ai' };
  } catch (error) {
    logger.warn('Publisher AI copy failed; using the built-in rules', { error: (error as Error).message });
    return { copy: ruleCopy(clip.title, clip.transcript), by: 'rules', note: 'The AI writer did not answer, so the built-in rules wrote it.' };
  }
}
