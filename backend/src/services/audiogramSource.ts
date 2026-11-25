import { Track } from '../models/Track';
import { Project, Recording } from '../models/Project';
import Brand from '../models/Brand';
import { voices } from './transcriptStart';
import { captionWordsFor } from './clipCaptionFile';
import { DEFAULT_AUDIOGRAM, MAX_VOICES, imageFile, mainSpeaker, sanitizeAudiogram, type AudiogramStyle } from '../utils/audiogram';
import { KEY_PREFIX } from './setupAssets';
import { canInProject, workspaceScope } from './workspaceAccess';

/**
 * What an audiogram is made from and starts with: the take's sound (the
 * studio's program file when there is one, it already holds everyone; else
 * each person's own voice, mixed), the show's name, who talks most in the
 * range, and the colours of the person's brand kit.
 */

export interface AudiogramSound { s3Keys: string[]; trackId: string | null }

/** The R2 keys to mix, and one track the review can play. Empty when the take has no sound. */
export async function audiogramSound(recordingId: string): Promise<AudiogramSound> {
  const program = await Track.findOne({ recordingId, type: 'video', sourceType: 'program', status: 'ready', hasAudio: { $ne: false } })
    .select('s3Key').lean<{ _id: unknown; s3Key?: string }>();
  if (program?.s3Key) return { s3Keys: [program.s3Key], trackId: String(program._id) };
  const byPerson = await voices(recordingId);
  const keys = Array.from(byPerson.values()).map((t) => t.s3Key).filter((k): k is string => Boolean(k)).slice(0, MAX_VOICES);
  if (!keys.length) return { s3Keys: [], trackId: null };
  const first = await Track.findOne({ recordingId, s3Key: keys[0] }).select('_id').lean<{ _id: unknown }>();
  return { s3Keys: keys, trackId: first ? String(first._id) : null };
}

export interface AudiogramDefaults { style: AudiogramStyle; cover: string | null; brand: { background: string; accent: string } | null }

/** The look a new audiogram starts with, from the show, the brand kit and the words in its range. */
export async function audiogramDefaults(userId: string, recordingId: string, range: { startSec: number; endSec: number }): Promise<AudiogramDefaults> {
  const recording = await Recording.findById(recordingId).select('projectId').lean<{ projectId?: unknown }>();
  const visible = recording ? await canInProject(userId, recording.projectId, 'view') : false;
  const [project, brand, words] = await Promise.all([
    visible && recording ? Project.findById(recording.projectId).select('name thumbnail').lean<{ name?: string; thumbnail?: string }>() : null,
    Brand.findOne((await workspaceScope(userId)).filter).sort({ updatedAt: -1 }).select('colors').lean<{ colors?: { background?: string; accent?: string } }>(),
    captionWordsFor(recordingId),
  ]);
  const cover = project?.thumbnail && imageFile(project.thumbnail) ? project.thumbnail : null;
  const colors = brand?.colors ? { background: brand.colors.background ?? DEFAULT_AUDIOGRAM.background, accent: brand.colors.accent ?? DEFAULT_AUDIOGRAM.waveColor } : null;
  const style = sanitizeAudiogram({
    background: colors?.background, waveColor: colors?.accent,
    title: project?.name ?? '', speaker: mainSpeaker(words, range.startSec, range.endSec),
  });
  return { style: typeof style === 'string' ? DEFAULT_AUDIOGRAM : style, cover, brand: colors };
}

/** The R2 key of a stored background picture, or null for anything else. */
export function imageKey(url: string): string | null {
  const file = imageFile(url);
  return file ? `${KEY_PREFIX}${file}` : null;
}

/** Sound levels sent to the review per second of the range, for its preview bars. */
export const LEVELS_PER_SEC = 20;

/**
 * The take's loudness across [startSec, endSec), 0..1, LEVELS_PER_SEC a
 * second: the loudest of every sound track's stored waveform at each moment
 * (everyone talking shows). Null when no track has one yet; the preview then
 * draws still bars rather than invented movement.
 */
export async function audiogramLevels(recordingId: string, startSec: number, endSec: number): Promise<number[] | null> {
  const tracks = await Track.find({ recordingId, type: 'audio', status: 'ready', isTranslatedTrack: { $ne: true }, 'waveformData.0': { $exists: true } })
    .select('waveformData duration').lean<Array<{ waveformData?: number[]; duration?: number }>>();
  const usable = tracks.filter((t) => t.waveformData?.length && (t.duration ?? 0) > 0);
  if (!usable.length || !(endSec > startSec)) return null;
  const n = Math.min(Math.ceil((endSec - startSec) * LEVELS_PER_SEC), 600 * LEVELS_PER_SEC);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const at = startSec + i / LEVELS_PER_SEC;
    let level = 0;
    for (const t of usable) {
      const data = t.waveformData as number[];
      const idx = Math.floor((at / (t.duration as number)) * data.length);
      if (idx >= 0 && idx < data.length) level = Math.max(level, data[idx]);
    }
    out.push(Math.round(Math.min(1, Math.max(0, level)) * 100) / 100);
  }
  return out;
}
