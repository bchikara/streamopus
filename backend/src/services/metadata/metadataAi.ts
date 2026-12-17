import type { LlmClient } from '../llm/client';
import { chunkSummaryPrompt, metadataPrompt, type ChunkSummary, type MetadataOutput } from '../llm/prompts';
import { fitTranscript } from '../llm/transcriptBudget';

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
    userId, feature: 'metadata', maxTokens: METADATA_MAX_TOKENS, ...prompt,
    check: (v) => (v.titles.some((t) => t.trim()) ? null : 'no title options'),
  });
  return { value: result.value, model: result.model, transcriptMode: prepared.mode };
}
