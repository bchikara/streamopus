import mongoose from 'mongoose';
import { ChapterSet } from '../../models/Chapter';
import { MetadataDraft, type IMetadataDraft } from '../../models/MetadataDraft';
import { Recording } from '../../models/Project';
import Transcript from '../../models/Transcript';
import type { LlmClient } from '../llm/client';
import { chunkSummaryPrompt, metadataPrompt, type ChunkSummary, type MetadataOutput } from '../llm/prompts';
import { fitTranscript } from '../llm/transcriptBudget';
import { buildDraft } from './metadataDraft';
import { checkMetadataEdits } from './metadataEdits';
import { starterMetadata } from './metadataStarter';
import { toSentences } from '../repurpose/transcriptFacts';
import { namedFullText } from '../speakerNamesEverywhere';

/**
 * Titles, description, tags and per-platform copy for a take (YouTube,
 * TikTok, LinkedIn, Instagram, X, Facebook), written from its transcript by
 * the model (services/llm) or, without AI, from the transcript's own words
 * (metadataStarter.ts), and stored as a draft the owner edits. Nothing is
 * ever posted from it: the composer and the Publisher only offer its lines
 * for a person (or their autopilot rules) to use. Chapters already made for
 * the take become the YouTube timestamps, within YouTube's rules.
 */

const METADATA_MAX_TOKENS = 4000;
const SUMMARY_MAX_TOKENS = 1000;

export interface MetadataView {
  titles: string[];
  chosenTitle: string;
  description: string;
  tags: string[];
  hashtags: string[];
  platforms: IMetadataDraft['platforms'];
  /** 'ai' or 'starter' (from the transcript's own words, no AI). */
  source: 'ai' | 'starter';
  chaptersIncluded: boolean;
  transcriptMode: 'full' | 'summarised';
  edited: boolean;
  generatedAt: string;
}

export function viewOf(d: IMetadataDraft | null): MetadataView | null {
  if (!d) return null;
  const p = d.platforms;
  return {
    titles: [...d.titles], chosenTitle: d.chosenTitle, description: d.description, tags: [...d.tags], hashtags: [...d.hashtags],
    platforms: {
      youtube: { title: p.youtube.title, description: p.youtube.description, tags: [...p.youtube.tags] },
      tiktok: { caption: p.tiktok.caption },
      linkedin: { post: p.linkedin.post },
      instagram: { caption: p.instagram?.caption ?? '' },
      x: { post: p.x?.post ?? '' },
      facebook: { title: p.facebook?.title ?? '', description: p.facebook?.description ?? '' },
    },
    source: d.source ?? 'ai',
    chaptersIncluded: d.chaptersIncluded, transcriptMode: d.transcriptMode, edited: d.edited, generatedAt: d.generatedAt.toISOString(),
  };
}

export async function getMetadata(recordingId: string): Promise<MetadataView | null> {
  return viewOf(await MetadataDraft.findOne({ recordingId }));
}

export type GenerateMetadataOutcome =
  | { ok: true; metadata: MetadataView }
  | { ok: false; reason: 'edited' | 'no-transcript' | 'no-speech' };

interface TranscriptDoc { fullText?: string; language?: string; duration?: number; words?: Array<{ start: number; end: number; text: string; speaker?: string }>; speakers?: Array<{ id: string; name?: string; sameAs?: string }> }

/** The text the writer reads: speakers by the names the owner chose, else the stored text. */
function transcriptText(t: TranscriptDoc): string {
  const named = namedFullText({ words: t.words ?? [], speakers: t.speakers ?? [] } as Parameters<typeof namedFullText>[0]);
  const full = (named ?? t.fullText ?? '').trim();
  return full || (t.words ?? []).map((w) => w.text.trim()).join(' ').trim();
}

/**
 * Writes a new draft: `mode` 'ai' with an available client (the caller
 * checks), 'starter' from the transcript's own words with no AI.
 */
export async function generateMetadata(
  llm: LlmClient | null, recordingId: string, userId: string, opts: { replaceEdited?: boolean; mode?: 'ai' | 'starter' } = {},
): Promise<GenerateMetadataOutcome> {
  const existing = await MetadataDraft.findOne({ recordingId }).select('edited').lean<{ edited?: boolean }>();
  if (existing?.edited && !opts.replaceEdited) return { ok: false, reason: 'edited' };
  const transcript = await Transcript.findOne({ recordingId }).select('fullText language duration words speakers').lean<TranscriptDoc>();
  if (!transcript) return { ok: false, reason: 'no-transcript' };
  const text = transcriptText(transcript);
  if (!text) return { ok: false, reason: 'no-speech' };

  const [recording, chapterSet] = await Promise.all([
    Recording.findById(recordingId).select('name duration').lean<{ name?: string; duration?: number }>(),
    ChapterSet.findOne({ recordingId }).select('chapters.startSec chapters.title').lean<{ chapters?: Array<{ startSec: number; title: string }> }>(),
  ]);
  const chapters = chapterSet?.chapters ?? [];
  const durationSec = Math.max(recording?.duration ?? 0, transcript.duration ?? 0) || undefined;
  if (opts.mode === 'starter' || !llm) {
    const out = starterMetadata({ takeName: recording?.name ?? '', sentences: toSentences(transcript.words ?? []), chapters });
    return saveDraft(recordingId, userId, buildDraft(out, chapters, durationSec), { transcriptMode: 'full', llmModel: '', source: 'starter' });
  }

  const prepared = await fitTranscript(text, async (chunk, index, total) => {
    const p = chunkSummaryPrompt({ chunk, index, total });
    const r = await llm.generateJson<ChunkSummary>({ userId, feature: 'metadata-chunk', tier: 'cheap', effort: 'low', maxTokens: SUMMARY_MAX_TOKENS, ...p });
    return r.value.summary;
  });
  const prompt = metadataPrompt({
    takeName: recording?.name ?? 'Untitled', language: transcript.language ?? '', transcript: prepared.text,
    mode: prepared.mode, chapterTitles: chapters.map((c) => c.title),
  });
  const result = await llm.generateJson<MetadataOutput>({
    userId, feature: 'metadata', maxTokens: METADATA_MAX_TOKENS, ...prompt,
    check: (v) => (v.titles.some((t) => t.trim()) ? null : 'no title options'),
  });

  return saveDraft(recordingId, userId, buildDraft(result.value, chapters, durationSec), { transcriptMode: prepared.mode, llmModel: result.model, source: 'ai' });
}

async function saveDraft(
  recordingId: string, userId: string, fields: ReturnType<typeof buildDraft>, how: { transcriptMode: 'full' | 'summarised'; llmModel: string; source: 'ai' | 'starter' },
): Promise<GenerateMetadataOutcome> {
  const saved = await MetadataDraft.findOneAndUpdate(
    { recordingId },
    { $set: { ...fields, ...how, userId: new mongoose.Types.ObjectId(userId), edited: false, generatedAt: new Date() } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  return { ok: true, metadata: viewOf(saved) as MetadataView };
}

export type SaveMetadataOutcome = { ok: true; metadata: MetadataView } | { ok: false; status: 400 | 404; message: string };

export async function saveMetadataEdits(recordingId: string, input: unknown): Promise<SaveMetadataOutcome> {
  const checked = checkMetadataEdits(input);
  if (!checked.ok) return { ok: false, status: 400, message: checked.message };
  const saved = await MetadataDraft.findOneAndUpdate({ recordingId }, { $set: { ...checked.set, edited: true } }, { new: true });
  if (!saved) return { ok: false, status: 404, message: 'Write the titles and description first.' };
  return { ok: true, metadata: viewOf(saved) as MetadataView };
}
