import type { LlmClient } from '../llm/client';
import { chunkSummaryPrompt, metadataPrompt, type ChunkSummary, type MetadataOutput } from '../llm/prompts';
import { fitTranscript } from '../llm/transcriptBudget';
import { figuresProblem } from '../llm/factCheck';
import type { CheckProblem } from '../llm/types';

/**
 * The model's titles, description and per-platform copy for one take: the
 * transcript fitted to the budget (long takes summarised by parts on the
 * cheap model), then one structured call on the default model. No database:
 * metadataService.ts stores the answer, and the AI quality eval
 * (llm/__eval__) calls this directly.
 */

export const METADATA_MAX_TOKENS = 4000;
const SUMMARY_MAX_TOKENS = 1000;

export interface MetadataAiInput { takeName: string; language: string; text: string; chapterTitles: string[] }
export interface MetadataAiResult { value: MetadataOutput; model: string; transcriptMode: 'full' | 'summarised' }

/**
 * What the answer should keep, as a retry wish (JsonCall.prefer): five
 * distinct titles under 70 characters, a LinkedIn post of 600-1200
 * characters, and only numbers and currencies the transcript says in the
 * titles and short copy. A miss is asked for once more; then the draft is
 * fitted to the limits as before (metadataDraft.ts).
 */
export function metadataWish(v: MetadataOutput, source: string): CheckProblem | null {
  const titles = v.titles.map((t) => t.trim()).filter(Boolean);
  if (new Set(titles.map((t) => t.toLowerCase())).size < 5) return { code: 'title-count', message: `give 5 distinct titles (got ${titles.length})` };
  const long = titles.filter((t) => t.length > 70);
  if (long.length) return { code: 'titles-too-long', message: `titles over 70 characters: ${long.map((t) => `"${t}" (${t.length})`).join(', ')}` };
  const li = v.linkedin.post.trim().length;
  if (li < 600 || li > 1200) return { code: 'linkedin-length', message: `the LinkedIn post is ${li} characters; write 600 to 1100` };
  const short = [...titles, v.youtube.title, v.tiktok.caption, v.instagram?.caption ?? '', v.x?.post ?? '', v.facebook?.title ?? ''].join('\n');
  return figuresProblem(short, source);
}

export async function writeMetadataWithAi(llm: LlmClient, userId: string, input: MetadataAiInput): Promise<MetadataAiResult> {
  const prepared = await fitTranscript(input.text, async (chunk, index, total) => {
    const p = chunkSummaryPrompt({ chunk, index, total });
    const r = await llm.generateJson<ChunkSummary>({ userId, feature: 'metadata-chunk', tier: 'cheap', effort: 'low', maxTokens: SUMMARY_MAX_TOKENS, ...p });
    return r.value.summary;
  });
  const prompt = metadataPrompt({
    takeName: input.takeName, language: input.language, transcript: prepared.text, mode: prepared.mode, chapterTitles: input.chapterTitles,
  });
  const result = await llm.generateJson<MetadataOutput>({
    userId, feature: 'metadata', maxTokens: METADATA_MAX_TOKENS, ...prompt, style: {},
    check: (v) => (v.titles.some((t) => t.trim()) ? null : { code: 'no-title', message: 'no title options' }),
    prefer: (v) => metadataWish(v, input.text),
  });
  return { value: result.value, model: result.model, transcriptMode: prepared.mode };
}
