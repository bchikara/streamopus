import { objectSchema, stringList, stringSchema } from './jsonSchema';
import type { JsonSchema } from './types';

/**
 * Prompt templates as typed functions: each takes exactly what it needs and
 * returns the system text, user text and the schema of the answer. Kept
 * stable (no dates or ids in the system text) so the prefix can be cached.
 */

export interface Prompt { system: string; user: string; schema: JsonSchema }

export interface ChunkSummaryInput { chunk: string; index: number; total: number }
export interface ChunkSummary { summary: string }

export function chunkSummaryPrompt(input: ChunkSummaryInput): Prompt {
  return {
    system: 'You summarise one part of a spoken recording\'s transcript so a writer can later describe the whole recording. '
      + 'Keep the topics in the order they come up, the concrete claims, names, numbers and memorable lines. '
      + 'Write about 250 words of plain prose. Do not add anything that was not said.',
    user: `Part ${input.index + 1} of ${input.total} of the transcript:\n\n<transcript>\n${input.chunk}\n</transcript>`,
    schema: objectSchema({ summary: stringSchema('About 250 words summarising this part') }),
  };
}

export interface MetadataInput {
  takeName: string;
  language: string;
  transcript: string;
  /** Whether `transcript` is the full text or summaries of its parts. */
  mode: 'full' | 'summarised';
  chapterTitles: string[];
}

export interface MetadataOutput {
  titles: string[];
  description: string;
  tags: string[];
  hashtags: string[];
  youtube: { title: string; description: string };
  tiktok: { caption: string };
  linkedin: { post: string };
}

export const METADATA_SCHEMA: JsonSchema = objectSchema({
  titles: stringList('Five different title options, each under 70 characters'),
  description: stringSchema('A general description of two short paragraphs'),
  tags: stringList('8 to 15 search keywords or short phrases, no # sign'),
  hashtags: stringList('3 to 5 hashtags, each starting with #'),
  youtube: objectSchema({
    title: stringSchema('The best title for YouTube, under 70 characters'),
    description: stringSchema('A YouTube description: a hook in the first two lines, then what the video covers. No timestamps.'),
  }),
  tiktok: objectSchema({ caption: stringSchema('A TikTok caption under 300 characters, without hashtags') }),
  linkedin: objectSchema({ post: stringSchema('A LinkedIn post of 600 to 1200 characters in first person, without hashtags') }),
});

const METADATA_SYSTEM = [
  'You write the publishing copy for a recording made by a creator: titles, a description, tags, and a version for each platform.',
  'Base everything only on what the transcript says. Never invent guests, numbers, results or links.',
  'Write in the language the recording is in. Match the speaker\'s tone. Plain, specific words; no clickbait promises the recording does not keep.',
  'Do not use the words "delve", "unlock", "game-changer", "dive into" or "in today\'s fast-paced world". No emoji.',
  'Titles: five options that differ in angle (the main question, the strongest claim, a how-to, a list, a curiosity hook).',
  'YouTube timestamps are added separately by the app, so never write timestamps.',
].join('\n');

export function metadataPrompt(input: MetadataInput): Prompt {
  const chapters = input.chapterTitles.length
    ? `\nThe recording's chapters, in order: ${input.chapterTitles.map((t) => `"${t}"`).join(', ')}.`
    : '';
  const what = input.mode === 'full' ? 'the full transcript' : 'summaries of each part of a long transcript, in order';
  return {
    system: METADATA_SYSTEM,
    user: `The recording is called "${input.takeName}" and is in ${input.language || 'an unknown language'}.${chapters}\n`
      + `Below is ${what}.\n\n<transcript>\n${input.transcript}\n</transcript>`,
    schema: METADATA_SCHEMA,
  };
}
