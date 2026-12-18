import type { LlmClient } from '../llm/client';
import { objectSchema, stringList, stringSchema } from '../llm/jsonSchema';
import { CREATOR_COPY_RULES, type Prompt } from '../llm/prompts';
import { figuresProblem } from '../llm/factCheck';
import type { CheckProblem } from '../llm/types';
import { logger } from '../../utils/logger';
import { fitText, hashtagsFrom, ruleCopy, type ClipCopy } from './rules';

/**
 * The words of a clip's post: written by the AI provider (services/llm) when
 * it is set up, else by the built-in rules (title, first sentence, hashtags
 * from the words said). An AI failure falls back to the rules and says so.
 */

const MAX_TOKENS = 800;
const TRANSCRIPT_CHARS = 6000;
/** A longer caption keeps its whole sentences that fit (the model often runs past the length it was asked for). */
const CAPTION_MAX = 200;

interface AiCopy { title: string; caption: string; hashtags: string[] }

const SYSTEM = [
  'You write the post for one short vertical clip (Shorts, Reels, TikTok) cut from a creator\'s recording: a title, a caption and hashtags.',
  CREATOR_COPY_RULES,
  'Write in the language the clip is in. The caption sounds like the creator posting their own clip: the hook first, in the speaker\'s own words and tone, plain and specific, one or two short sentences. It is their take on the moment (a reaction, a confession, a verdict, a joke they would make), not a summary that repeats the transcript line by line.',
].join('\n');

export function clipCopyPrompt(title: string, transcript: string): Prompt {
  return {
    system: SYSTEM,
    user: `The clip is titled "${title}". Its transcript:\n\n<transcript>\n${transcript.slice(0, TRANSCRIPT_CHARS)}\n</transcript>`,
    schema: objectSchema({
      title: stringSchema('A title under 60 characters built on the most specific thing said in the clip'),
      caption: stringSchema('One or two short sentences, at most 25 words (under 160 characters), without hashtags'),
      hashtags: stringList('3 to 5 hashtags starting with #, specific to what the clip is about'),
    }),
  };
}

const cleanTags = (list: string[]): string[] => {
  const seen = new Set<string>();
  return list.map((t) => t.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')).filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, 5).map((t) => `#${t}`);
};

/** Whole sentences from the start that fit `max`; when not even the first fits, a word-boundary cut (fitText). */
export function fitSentences(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const sentences = t.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [];
  let out = '';
  for (const s of sentences) {
    if ((out + s).trim().length > max) break;
    out += s;
  }
  return out.trim() || fitText(t, max);
}

/** The caption length asked for, as a retry wish (JsonCall.prefer): a long one is still used, cut by fitSentences. */
export function captionWish(v: AiCopy): CheckProblem | null {
  const c = v.caption.trim();
  const words = c.split(/\s+/).filter(Boolean).length;
  if (c.length <= CAPTION_MAX && words <= 30) return null;
  return { code: 'caption-length', message: `the caption is ${c.length} characters and ${words} words; write one or two short sentences, at most 25 words and under 160 characters` };
}

/** Null when the answer is usable: a title, and only figures the clip says. */
export function copyProblem(v: AiCopy, transcript: string): CheckProblem | null {
  if (!v.title.trim()) return { code: 'no-title', message: 'no title' };
  return figuresProblem(`${v.title} ${v.caption}`, transcript.slice(0, TRANSCRIPT_CHARS));
}

export async function writeClipCopy(
  llm: LlmClient | null, userId: string, clip: { title: string; transcript: string }, style: { platform?: string; workspaceId?: string } = {},
): Promise<{ copy: ClipCopy; by: 'ai' | 'rules'; note?: string }> {
  if (!llm?.available) return { copy: ruleCopy(clip.title, clip.transcript), by: 'rules' };
  try {
    const r = await llm.generateJson<AiCopy>({
      userId, feature: 'publisher-copy', tier: 'cheap', effort: 'low', maxTokens: MAX_TOKENS, ...clipCopyPrompt(clip.title, clip.transcript),
      check: (v) => copyProblem(v, clip.transcript), prefer: captionWish, style,
    });
    const tags = cleanTags(r.value.hashtags);
    return { copy: { title: fitText(r.value.title, 90), caption: fitSentences(r.value.caption, CAPTION_MAX), hashtags: tags.length ? tags : hashtagsFrom(clip.transcript) }, by: 'ai' };
  } catch (error) {
    logger.warn('Publisher AI copy failed; using the built-in rules', { error: (error as Error).message });
    return { copy: ruleCopy(clip.title, clip.transcript), by: 'rules', note: 'The AI writer did not answer, so the built-in rules wrote it.' };
  }
}
