import type { RepurposeKind } from '../../models/RepurposeDraft';
import type { LlmClient } from '../llm/client';
import { objectSchema, stringList, stringSchema } from '../llm/jsonSchema';
import { chunkSummaryPrompt, type ChunkSummary } from '../llm/prompts';
import { fitTranscript } from '../llm/transcriptBudget';
import type { JsonSchema } from '../llm/types';
import { chapterLines, linkLines, LINKEDIN_LIMIT, THREAD_SEPARATOR, usableChapters, X_POST_LIMIT, type RepurposeChapter } from './starter';
import { fit, type FoundLink } from './transcriptFacts';

/**
 * The AI version of each draft (services/llm): one structured call per kind
 * from the transcript (summarised by parts when long), the take's chapters
 * and the links said in it. Timestamps and links never come from the model:
 * the app adds the real ones, so nothing is invented. The answer is turned
 * into the same Markdown the starter writes.
 */

export interface AiInput {
  userId: string;
  title: string;
  language: string;
  transcript: string;
  chapters: RepurposeChapter[];
  links: FoundLink[];
}

export interface AiDraft { body: string; model: string; transcriptMode: 'full' | 'summarised' }

const SUMMARY_MAX_TOKENS = 1000;

const SYSTEM = [
  'You turn a creator\'s recording into written content they will publish under their own name.',
  'Base everything only on what the transcript says. Never invent guests, numbers, results, quotes or links.',
  'Write in the language the recording is in and match the speaker\'s tone. Plain, specific words; no clickbait.',
  'Do not use the words "delve", "unlock", "game-changer", "dive into", "in today\'s fast-paced world" or "buckle up". No emoji, no hashtags.',
  'Never write timestamps or web addresses: the app adds the real ones.',
].join('\n');

interface Spec { schema: JsonSchema; ask: string; maxTokens: number; render: (v: Record<string, unknown>, i: AiInput) => string; check?: (v: Record<string, unknown>) => string | null }

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

function extras(i: AiInput, withChapters: boolean): string[] {
  const chapters = usableChapters(i.chapters);
  const out: string[] = [];
  if (withChapters && chapters.length) out.push('## Chapters', chapterLines(chapters).join('\n'));
  if (i.links.length) out.push('## Links mentioned', linkLines(i.links).join('\n'));
  return out;
}

const SPECS: Record<RepurposeKind, Spec> = {
  'show-notes': {
    ask: 'Write podcast show notes: a summary of two or three sentences, 3 to 6 key takeaways, and the books, tools, people or resources mentioned by name.',
    maxTokens: 1500,
    schema: objectSchema({ summary: stringSchema('Two or three sentences'), takeaways: stringList('3 to 6 key takeaways, one sentence each'), resources: stringList('Books, tools, people or resources mentioned by name; empty when none') }),
    render: (v, i) => [
      `# ${i.title}`, '## Summary', str(v.summary),
      ...(list(v.takeaways).length ? ['## Key takeaways', list(v.takeaways).map((t) => `- ${t}`).join('\n')] : []),
      ...extras(i, true),
      ...(list(v.resources).length ? ['## Mentioned', list(v.resources).map((t) => `- ${t}`).join('\n')] : []),
    ].join('\n\n'),
  },
  blog: {
    ask: 'Write a blog post of 700 to 1200 words based on the recording: a title, an introduction, 3 to 6 sections with headings, and a short conclusion.',
    maxTokens: 4000,
    schema: objectSchema({
      title: stringSchema('The post title'), intro: stringSchema('One or two paragraphs'),
      sections: { type: 'array', items: objectSchema({ heading: stringSchema(), body: stringSchema('One to three paragraphs') }) },
      conclusion: stringSchema('One short paragraph'),
    }),
    render: (v, i) => {
      const sections = Array.isArray(v.sections) ? v.sections as Array<Record<string, unknown>> : [];
      return [`# ${str(v.title) || i.title}`, str(v.intro), ...sections.flatMap((s) => [`## ${str(s.heading)}`, str(s.body)]), str(v.conclusion), ...extras(i, false)].filter(Boolean).join('\n\n');
    },
    check: (v) => (Array.isArray(v.sections) && v.sections.length ? null : 'no sections'),
  },
  newsletter: {
    ask: 'Write an email newsletter about this recording for the creator\'s subscribers: a subject line under 60 characters, a preview line under 90 characters, and a body of 200 to 400 words that ends by inviting them to listen.',
    maxTokens: 2000,
    schema: objectSchema({ subject: stringSchema('Under 60 characters'), preview: stringSchema('Under 90 characters'), body: stringSchema('200 to 400 words, paragraphs separated by blank lines') }),
    render: (v, i) => [`Subject: ${fit(str(v.subject), 80)}`, `Preview: ${fit(str(v.preview), 120)}`, str(v.body), ...extras(i, false)].join('\n\n'),
  },
  'x-thread': {
    ask: `Write an X (Twitter) thread of 5 to 9 posts about this recording. The first post is the hook. Each post under ${X_POST_LIMIT - 8} characters. Do not number the posts.`,
    maxTokens: 2000,
    schema: objectSchema({ posts: stringList('5 to 9 posts in order') }),
    render: (v) => {
      const posts = list(v.posts);
      return posts.map((p, n) => { const tag = ` ${n + 1}/${posts.length}`; return `${fit(p, X_POST_LIMIT - tag.length)}${tag}`; }).join(THREAD_SEPARATOR);
    },
    check: (v) => (list(v.posts).length >= 2 ? null : 'fewer than two posts'),
  },
  linkedin: {
    ask: 'Write a LinkedIn post about this recording in first person, 800 to 1500 characters, short paragraphs, ending with a question for readers.',
    maxTokens: 1500,
    schema: objectSchema({ post: stringSchema('800 to 1500 characters') }),
    render: (v) => fit(str(v.post), LINKEDIN_LIMIT),
  },
};

function userText(kind: RepurposeKind, i: AiInput, mode: 'full' | 'summarised'): string {
  const chapters = usableChapters(i.chapters);
  const chapterNote = chapters.length ? `\nIts chapters, in order: ${chapters.map((c) => `"${c.title}"`).join(', ')}.` : '';
  const what = mode === 'full' ? 'the full transcript' : 'summaries of each part of a long transcript, in order';
  return `${SPECS[kind].ask}\n\nThe recording is called "${i.title}" and is in ${i.language || 'an unknown language'}.${chapterNote}\n`
    + `Below is ${what}.\n\n<transcript>\n${i.transcript}\n</transcript>`;
}

/** The draft of one kind written by the model; throws LlmError (unavailable without a key). */
export async function writeWithAi(llm: LlmClient, kind: RepurposeKind, input: AiInput): Promise<AiDraft> {
  const prepared = await fitTranscript(input.transcript, async (chunk, index, total) => {
    const p = chunkSummaryPrompt({ chunk, index, total });
    const r = await llm.generateJson<ChunkSummary>({ userId: input.userId, feature: 'repurpose-chunk', tier: 'cheap', effort: 'low', maxTokens: SUMMARY_MAX_TOKENS, ...p });
    return r.value.summary;
  });
  const spec = SPECS[kind];
  const result = await llm.generateJson<Record<string, unknown>>({
    userId: input.userId, feature: `repurpose-${kind}`, system: SYSTEM, user: userText(kind, input, prepared.mode),
    schema: spec.schema, maxTokens: spec.maxTokens, check: spec.check,
  });
  return { body: spec.render(result.value, input).trim(), model: result.model, transcriptMode: prepared.mode };
}
