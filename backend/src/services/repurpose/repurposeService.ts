import mongoose from 'mongoose';
import { Podcast, PodcastEpisode } from '../../models/Podcast';
import { Export, Recording } from '../../models/Project';
import {
  REPURPOSE_KINDS, REPURPOSE_MAX_CHARS, RepurposeDraft,
  type IRepurposeDraft, type RepurposeKind, type RepurposeSource,
} from '../../models/RepurposeDraft';
import Transcript from '../../models/Transcript';
import { getChapters } from '../chapterService';
import type { LlmClient } from '../llm/client';
import { writeWithAi } from './aiWriter';
import { markdownToNotesHtml, nextVersions } from './episodeNotes';
import { starterDraft, type RepurposeFacts } from './starter';
import { extractLinks, toSentences, type TimedWord } from './transcriptFacts';

/**
 * Show notes, blog post, newsletter, X thread and LinkedIn post for a take
 * (models/RepurposeDraft.ts): written by AI when it is set up, or as a
 * starter from the transcript and chapters without AI; edited by the owner
 * with a light history; show notes copied into a podcast episode made from
 * this take. Controllers stay thin on top of this.
 */

export const isRepurposeKind = (v: unknown): v is RepurposeKind => typeof v === 'string' && (REPURPOSE_KINDS as readonly string[]).includes(v);

export interface DraftView {
  kind: RepurposeKind; body: string; source: RepurposeSource; edited: boolean; transcriptMode: 'full' | 'summarised';
  generatedAt: string; updatedAt: string;
  versions: Array<{ index: number; source: RepurposeSource; savedAt: string; preview: string }>;
  pushedTo?: { episodeId: string; at: string };
}

export function draftView(d: IRepurposeDraft): DraftView {
  return {
    kind: d.kind, body: d.body, source: d.source, edited: d.edited, transcriptMode: d.transcriptMode,
    generatedAt: d.generatedAt.toISOString(), updatedAt: d.updatedAt.toISOString(),
    versions: d.versions.map((v, index) => ({ index, source: v.source, savedAt: v.savedAt.toISOString(), preview: v.body.replace(/\s+/g, ' ').slice(0, 120) })),
    ...(d.pushedTo?.episodeId ? { pushedTo: { episodeId: String(d.pushedTo.episodeId), at: d.pushedTo.at.toISOString() } } : {}),
  };
}

export async function listDrafts(recordingId: string): Promise<DraftView[]> {
  const rows = await RepurposeDraft.find({ recordingId });
  return rows.map(draftView);
}

interface TranscriptDoc { fullText?: string; language?: string; words?: TimedWord[] }
export interface TakeFacts extends RepurposeFacts { language: string; transcript: string }

/** What every draft is made from, or why there is nothing to make it from. */
export async function takeFacts(recordingId: string): Promise<TakeFacts | 'no-transcript' | 'no-speech'> {
  const t = await Transcript.findOne({ recordingId }).select('fullText language words.start words.text').lean<TranscriptDoc>();
  if (!t) return 'no-transcript';
  const words = t.words ?? [];
  const transcript = (t.fullText ?? '').trim() || words.map((w) => w.text.trim()).join(' ').trim();
  if (!transcript) return 'no-speech';
  const [rec, chapters] = await Promise.all([
    Recording.findById(recordingId).select('name').lean<{ name?: string }>(),
    getChapters(recordingId),
  ]);
  return {
    title: rec?.name?.trim() || 'Untitled', language: t.language ?? '', transcript,
    sentences: toSentences(words), links: extractLinks(words),
    chapters: chapters.chapters.map((c) => ({ start: c.start, title: c.title })),
  };
}

export type GenerateOutcome = { ok: true; draft: DraftView } | { ok: false; reason: 'edited' | 'no-transcript' | 'no-speech' };

/** Write one kind again ('ai' needs an available client; the caller checks). The old text goes into the history. */
export async function generateDraft(
  recordingId: string, userId: string, kind: RepurposeKind, opts: { mode: 'ai' | 'starter'; llm?: LlmClient; replaceEdited?: boolean },
): Promise<GenerateOutcome> {
  const existing = await RepurposeDraft.findOne({ recordingId, kind });
  if (existing?.edited && !opts.replaceEdited) return { ok: false, reason: 'edited' };
  const facts = await takeFacts(recordingId);
  if (typeof facts === 'string') return { ok: false, reason: facts };
  const written = opts.mode === 'ai' && opts.llm
    ? await writeWithAi(opts.llm, kind, { userId, title: facts.title, language: facts.language, transcript: facts.transcript, chapters: facts.chapters, links: facts.links })
    : { body: starterDraft(kind, facts), model: '', transcriptMode: 'full' as const };
  const now = new Date();
  const versions = existing ? nextVersions(existing, now, true) : [];
  const saved = await RepurposeDraft.findOneAndUpdate(
    { recordingId, kind },
    { $set: {
      userId: new mongoose.Types.ObjectId(userId), body: written.body.slice(0, REPURPOSE_MAX_CHARS), source: opts.mode, edited: false,
      llmModel: written.model, transcriptMode: written.transcriptMode, generatedAt: now, versions,
    } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  return { ok: true, draft: draftView(saved) };
}

export type SaveOutcome = { ok: true; draft: DraftView } | { ok: false; status: 400 | 404; message: string };

/** The owner's text (PATCH). */
export async function saveDraftBody(recordingId: string, kind: RepurposeKind, input: unknown): Promise<SaveOutcome> {
  const body = (input as { body?: unknown } | null)?.body;
  if (typeof body !== 'string') return { ok: false, status: 400, message: 'Send the text as body.' };
  if (body.length > REPURPOSE_MAX_CHARS) return { ok: false, status: 400, message: `Keep it under ${REPURPOSE_MAX_CHARS.toLocaleString('en')} characters.` };
  const d = await RepurposeDraft.findOne({ recordingId, kind });
  if (!d) return { ok: false, status: 404, message: 'Write a draft first.' };
  if (d.body === body) return { ok: true, draft: draftView(d) };
  d.versions = nextVersions(d, new Date());
  d.body = body;
  d.source = 'owner';
  d.edited = true;
  await d.save();
  return { ok: true, draft: draftView(d) };
}

/** Put an earlier text back; the current one is kept in the history. */
export async function restoreVersion(recordingId: string, kind: RepurposeKind, index: unknown): Promise<SaveOutcome> {
  const d = await RepurposeDraft.findOne({ recordingId, kind });
  if (!d) return { ok: false, status: 404, message: 'Nothing to restore.' };
  const n = typeof index === 'number' && Number.isInteger(index) ? index : -1;
  const v = d.versions[n];
  if (!v) return { ok: false, status: 400, message: 'That version is gone.' };
  const rest = d.versions.filter((_x, i) => i !== n);
  d.versions = nextVersions({ body: d.body, source: d.source, updatedAt: d.updatedAt, versions: rest }, new Date(), true);
  d.body = v.body;
  d.source = v.source;
  d.edited = true;
  await d.save();
  return { ok: true, draft: draftView(d) };
}

export interface EpisodeOption { id: string; title: string; podcastTitle: string; status: string; hasNotes: boolean }

/** The caller's podcast episodes made from this take or from an export of it. */
export async function episodesOfTake(recordingId: string, userId: string): Promise<EpisodeOption[]> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return [];
  const rid = new mongoose.Types.ObjectId(recordingId);
  const exports = await Export.find({ recordingId: rid }).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  const episodes = await PodcastEpisode.find({
    userId: new mongoose.Types.ObjectId(userId),
    $or: [{ 'source.kind': 'take', 'source.id': rid }, { 'source.kind': 'export', 'source.id': { $in: exports.map((e) => e._id) } }],
  }).select('title podcastId status notes').sort({ createdAt: -1 }).limit(20)
    .lean<Array<{ _id: mongoose.Types.ObjectId; title: string; podcastId: mongoose.Types.ObjectId; status: string; notes?: string }>>();
  const shows = await Podcast.find({ _id: { $in: episodes.map((e) => e.podcastId) } }).select('title').lean<Array<{ _id: mongoose.Types.ObjectId; title: string }>>();
  const names = new Map(shows.map((s) => [String(s._id), s.title]));
  return episodes.map((e) => ({ id: String(e._id), title: e.title, podcastTitle: names.get(String(e.podcastId)) ?? '', status: e.status, hasNotes: Boolean(e.notes?.trim()) }));
}

export type PushOutcome = { ok: true; draft: DraftView; episodeId: string } | { ok: false; status: 400 | 404; message: string };

/** Copy the show notes into the episode's description (the feed picks them up on its next read). */
export async function pushShowNotes(recordingId: string, userId: string, episodeId: unknown): Promise<PushOutcome> {
  if (typeof episodeId !== 'string' || !mongoose.Types.ObjectId.isValid(episodeId)) return { ok: false, status: 400, message: 'Pick an episode.' };
  const d = await RepurposeDraft.findOne({ recordingId, kind: 'show-notes' });
  if (!d || !d.body.trim()) return { ok: false, status: 404, message: 'Write the show notes first.' };
  const mine = await episodesOfTake(recordingId, userId);
  if (!mine.some((e) => e.id === episodeId)) return { ok: false, status: 404, message: 'That episode is not made from this take.' };
  await PodcastEpisode.updateOne({ _id: episodeId }, { $set: { notes: markdownToNotesHtml(d.body) } });
  d.pushedTo = { episodeId: new mongoose.Types.ObjectId(episodeId), at: new Date() };
  await d.save();
  return { ok: true, draft: draftView(d), episodeId };
}
