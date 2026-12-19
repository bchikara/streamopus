import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { Export } from '../../models/Project';
import { Track } from '../../models/Track';
import { Transcript } from '../../models/Transcript';
import { ChapterSet } from '../../models/Chapter';
import { Podcast, PodcastEpisode, type IEpisodeChapter } from '../../models/Podcast';
import { getFile, putFileStreamed } from '../r2Service';
import { ownedRecording } from '../editSource';
import { speakerNameMap } from '../../utils/speakerNames';
import { statusOf, type ExportRow } from '../export/exportStore';
import { run } from '../media/probe';
import { srtOf, vttOf } from '../../utils/subtitleFile';
import { wordsToCues } from './transcriptCues';
import { storageKeys, type EpisodeRow } from './access';
import { logger } from '../../utils/logger';
import { ffArgs } from '../../utils/ffmpegInput';
import { withEpisodeBookends } from './episodeBookends';
import { ExportError } from '../export/inputs';

/**
 * Stores an episode's files where the feed serves them from
 * (podcasts/<podcast>/<guid>.*), so deleting or re-rendering the export never
 * breaks a published episode. From an audio export: its MP3 or M4A copied as
 * it is, with the chapters written into it and its SRT/VTT caption files when
 * it has them. From a take: its sound made into a 128 kbps MP3 with ffmpeg,
 * chapters from the take's chapter list, a transcript from its words.
 * Run by queues/podcastQueue.ts; the row's media.state says where it is.
 */

export class EpisodeMediaError extends Error {}

const AUDIO_FORMATS: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/x-m4a' };
const FFMPEG_MS = 60 * 60_000;

interface Prepared { file: string; type: string; durationSec: number; chapters: IEpisodeChapter[]; srt?: string; vtt?: string; language?: string }

/** The export when it is the episode owner's, finished, and an MP3 or M4A. */
export async function usableExport(exportId: unknown, userId: string): Promise<ExportRow | string> {
  if (typeof exportId !== 'string' || !mongoose.Types.ObjectId.isValid(exportId)) return 'Pick an export.';
  const row = await Export.findOne({ _id: exportId, userId }).select('-doc').lean<ExportRow>();
  if (!row) return 'Pick an export.';
  if (statusOf(row) !== 'ready' || !row.files?.length) return 'That export is not finished yet.';
  if (!AUDIO_FORMATS[row.format]) return 'Podcast apps play MP3 or M4A. Export the edit as Podcast (MP3) and pick that.';
  return row;
}

async function probeDuration(file: string): Promise<number> {
  const r = await run('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]), 120_000);
  const d = Number(r.out.trim());
  return Number.isFinite(d) && d > 0 ? Math.round(d * 1000) / 1000 : 0;
}

async function fromExport(row: ExportRow, dir: string): Promise<Prepared> {
  const files = row.files ?? [];
  const audio = files[0];
  const file = path.join(dir, `audio.${row.format}`);
  await getFile(audio.key, file);
  const caption = async (ext: 'srt' | 'vtt') => {
    const f = files.find((x) => x.name.toLowerCase().endsWith(`.${ext}`));
    if (!f) return undefined;
    const local = path.join(dir, `captions.${ext}`);
    await getFile(f.key, local);
    return fs.readFileSync(local, 'utf8');
  };
  return {
    file, type: AUDIO_FORMATS[row.format], durationSec: row.durationSec || (await probeDuration(file)),
    chapters: (row.chapters ?? []).map((c) => ({ start: c.start, title: c.title })),
    srt: await caption('srt'), vtt: await caption('vtt'), ...(row.subtitles?.language ? { language: row.subtitles.language } : {}),
  };
}

interface TrackLean { _id: mongoose.Types.ObjectId; s3Key?: string; type: string; sourceType?: string; hasAudio?: boolean }

/** The one file of the take that holds everyone's sound: the program recording, or the only track with sound. */
export async function takeSoundTrack(recordingId: mongoose.Types.ObjectId): Promise<TrackLean> {
  const tracks = await Track.find({ recordingId, status: 'ready', isTranslatedTrack: { $ne: true } })
    .select('s3Key type sourceType hasAudio').lean<TrackLean[]>();
  const program = tracks.find((t) => t.sourceType === 'program' && t.s3Key);
  if (program) return program;
  const withSound = tracks.filter((t) => t.s3Key && t.sourceType !== 'screen' && (t.type === 'audio' || t.hasAudio !== false));
  if (withSound.length === 1) return withSound[0];
  if (withSound.length === 0) throw new EpisodeMediaError('This take has no sound to publish.');
  throw new EpisodeMediaError('This take has each person on a separate track. Export it from the editor as Podcast (MP3) and publish that export.');
}

async function takeTranscript(transcriptId: mongoose.Types.ObjectId | undefined): Promise<Pick<Prepared, 'srt' | 'vtt' | 'language'>> {
  if (!transcriptId) return {};
  const t = await Transcript.findById(transcriptId).select('words speakers language').lean<{ words?: Array<{ start: number; end: number; text: string; speaker?: string }>; speakers?: Array<{ id: string; name?: string; sameAs?: string }>; language?: string }>();
  const names = speakerNameMap(t?.words ?? [], t?.speakers);
  const cues = wordsToCues(t?.words ?? [], names);
  return cues.length ? { srt: srtOf(cues), vtt: vttOf(cues), ...(t?.language ? { language: t.language } : {}) } : {};
}

async function fromTake(recordingId: string, userId: string, dir: string): Promise<Prepared> {
  const rec = await ownedRecording(recordingId, userId);
  if (!rec) throw new EpisodeMediaError('That take is not in your library any more.');
  const track = await takeSoundTrack(rec._id);
  const input = path.join(dir, 'source');
  await getFile(String(track.s3Key), input);
  const file = path.join(dir, 'episode.mp3');
  const r = await run('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-y', '-i', input, '-vn', '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k', '-id3v2_version', '3', file]), FFMPEG_MS);
  if (r.code !== 0) { logger.warn('Podcast take encode failed', { recordingId, err: r.err.slice(-500) }); throw new EpisodeMediaError('The take’s sound could not be made into an MP3.'); }
  const set = await ChapterSet.findOne({ recordingId: rec._id }).select('chapters').lean<{ chapters?: Array<{ startSec: number; title: string }> }>();
  return {
    file, type: 'audio/mpeg', durationSec: await probeDuration(file),
    chapters: (set?.chapters ?? []).map((c) => ({ start: c.startSec, title: c.title })), ...(await takeTranscript(rec.transcriptId)),
  };
}

async function storeText(key: string, dir: string, name: string, text: string, type: string): Promise<string> {
  const local = path.join(dir, name);
  fs.writeFileSync(local, text);
  await putFileStreamed(key, local, type);
  return key;
}

async function store(ep: EpisodeRow, p: Prepared, dir: string): Promise<void> {
  const keys = storageKeys(String(ep.podcastId), ep.guid);
  const sizeBytes = await putFileStreamed(keys.audio(p.type), p.file, p.type);
  const transcript = {
    ...(p.srt ? { srtKey: await storeText(keys.srt, dir, 'out.srt', p.srt, 'application/x-subrip') } : {}),
    ...(p.vtt ? { vttKey: await storeText(keys.vtt, dir, 'out.vtt', p.vtt, 'text/vtt') } : {}),
    ...(p.language ? { language: p.language } : {}),
  };
  await PodcastEpisode.updateOne({ _id: ep._id }, {
    $set: { media: { state: 'ready', key: keys.audio(p.type), type: p.type, sizeBytes, durationSec: p.durationSec }, chapters: p.chapters, transcript },
  });
  await Podcast.updateOne({ _id: ep.podcastId }, { $set: { updatedAt: new Date() } });
}

/** Make and store the episode's files; on failure the row says why in plain words. */
export async function prepareEpisode(episodeId: string): Promise<void> {
  const ep = await PodcastEpisode.findById(episodeId).lean<EpisodeRow>();
  if (!ep || ep.media?.state === 'ready') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-podcast-'));
  try {
    const userId = String(ep.userId);
    let prepared: Prepared;
    if (ep.source.kind === 'export') {
      const row = await usableExport(String(ep.source.id), userId);
      if (typeof row === 'string') throw new EpisodeMediaError(row);
      prepared = await fromExport(row, dir);
    } else {
      prepared = await fromTake(String(ep.source.id), userId, dir);
    }
    // The show's intro and outro (episodeBookends.ts), levelled with the episode to -16 LUFS.
    if (ep.bookends) prepared = await withEpisodeBookends(prepared, ep.bookends, dir, new AbortController().signal);
    await store(ep, prepared, dir);
  } catch (error) {
    const message = error instanceof EpisodeMediaError ? error.message : error instanceof ExportError ? error.userMessage : 'The episode’s sound could not be stored. Try again.';
    if (!(error instanceof EpisodeMediaError) && !(error instanceof ExportError)) logger.error('Podcast episode media failed', error as Error);
    await PodcastEpisode.updateOne({ _id: ep._id }, { $set: { 'media.state': 'error', 'media.error': message } });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
