import type { RepurposeKind } from '../../models/RepurposeDraft';
import type { LlmClient } from '../llm/client';
import { objectSchema, stringList, stringSchema } from '../llm/jsonSchema';
import { chunkSummaryPrompt, CREATOR_COPY_RULES, type ChunkSummary } from '../llm/prompts';
import { fitTranscript } from '../llm/transcriptBudget';
import type { CheckResult, JsonSchema } from '../llm/types';
import { chapterLines, linkLines, LINKEDIN_LIMIT, THREAD_SEPARATOR, usableChapters, X_POST_LIMIT, type RepurposeChapter } from './starter';
import { fit, type FoundLink } from './transcriptFacts';
import { figuresProblem } from '../llm/factCheck';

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
  CREATOR_COPY_RULES,
  'Write in the language the recording is in. No hashtags.',
  'Never write timestamps or web addresses: the app adds the real ones.',
].join('\n');

interface Spec {
  schema: JsonSchema; ask: string; maxTokens: number;
  render: (v: Record<string, unknown>, i: AiInput) => string;
  check?: (v: Record<string, unknown>) => CheckResult;
  /** A retry wish (JsonCall.prefer): counts, lengths and figures the answer should keep; `source` is the transcript. */
  prefer?: (v: Record<string, unknown>, source: string) => CheckResult;
}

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
    ask: 'Write show notes for this recording as the host: a summary of two or three sentences in first person (we or I) that opens with the most specific thing said, 3 to 6 key takeaways that each name a concrete number, action or opinion from the recording, and the books, tools, products, companies or people mentioned by name.',
    maxTokens: 1500,
    schema: objectSchema({ summary: stringSchema('Two or three sentences'), takeaways: stringList('3 to 6 key takeaways, one concrete sentence each, in the speakers\' terms'), resources: stringList('Books, tools, products, companies or people a listener could look up, named in the recording; never the show itself; empty when none') }),
    prefer: (v, source) => {
      const n = list(v.takeaways).length;
      if (n < 3 || n > 6) return { code: 'takeaway-count', message: `there are ${n} takeaways; give 3 to 6` };
      return figuresProblem([str(v.summary), ...list(v.takeaways)].join('\n'), source);
    },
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
    check: (v) => (Array.isArray(v.sections) && v.sections.length ? null : { code: 'no-sections', message: 'no sections' }),
  },
  newsletter: {
    ask: 'Write an email newsletter about this recording for the creator\'s subscribers: a subject line under 60 characters, a preview line under 90 characters, and a body of 200 to 400 words that ends by inviting them to listen.',
    maxTokens: 2000,
    schema: objectSchema({ subject: stringSchema('Under 60 characters'), preview: stringSchema('Under 90 characters'), body: stringSchema('200 to 400 words, paragraphs separated by blank lines') }),
    render: (v, i) => [`Subject: ${fit(str(v.subject), 80)}`, `Preview: ${fit(str(v.preview), 120)}`, str(v.body), ...extras(i, false)].join('\n\n'),
  },
  'x-thread': {
    ask: `Write an X (Twitter) thread of 5 to 8 posts about this recording, as the creator in first person. The first post is the hook: the single most surprising specific thing said, under 200 characters, no "thread" or "here is what happened". Then one idea per post: one or two short sentences, at most 40 words and under ${X_POST_LIMIT - 40} characters. Do not number the posts.`,
    maxTokens: 2000,
    schema: objectSchema({ posts: stringList('5 to 9 posts in order') }),
    render: (v) => {
      const posts = list(v.posts);
      return posts.map((p, n) => { const tag = ` ${n + 1}/${posts.length}`; return `${fit(p, X_POST_LIMIT - tag.length)}${tag}`; }).join(THREAD_SEPARATOR);
    },
    check: (v) => (list(v.posts).length >= 2 ? null : { code: 'post-count', message: 'fewer than two posts' }),
    prefer: (v, source) => {
      const posts = list(v.posts);
      if (posts.length < 5 || posts.length > 9) return { code: 'post-count', message: `the thread has ${posts.length} posts; write 5 to 8` };
      const long = posts.map((p, n) => ({ p, n })).filter(({ p }) => p.length > X_POST_LIMIT - 40);
      if (long.length) return { code: 'post-length', message: `post ${long.map(({ n }) => n + 1).join(', ')} ${long.length === 1 ? 'is' : 'are'} over ${X_POST_LIMIT - 40} characters; keep each to one or two short sentences` };
      return figuresProblem(posts.join('\n'), source);
    },
  },
  linkedin: {
    ask: 'Write a LinkedIn post about this recording as the creator in first person (not a listener), 800 to 1500 characters: a specific first line, short paragraphs, the most useful point the speakers actually made (never a lesson or reflection they did not say). End with a genuine question for readers only if it follows from the lesson.',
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

/** Voice examples from the creator's posts on the platform a kind is written for (X, LinkedIn), else from any platform. */
const styleFor = (kind: RepurposeKind): { platform?: string } => (kind === 'x-thread' ? { platform: 'x' } : kind === 'linkedin' ? { platform: 'linkedin' } : {});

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
    schema: spec.schema, maxTokens: spec.maxTokens, check: spec.check, style: styleFor(kind),
    prefer: spec.prefer ? (v) => spec.prefer?.(v, input.transcript) ?? null : undefined,
  });
  return { body: spec.render(result.value, input).trim(), model: result.model, transcriptMode: prepared.mode };
}
