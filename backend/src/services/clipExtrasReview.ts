import { SoundFile } from '../models/SoundFile';
import { llmAvailable } from './llm';
import { audiogramLevels, LEVELS_PER_SEC } from './audiogramSource';
import { clipBrandKit, logoKey, takeMarks } from './clipExtrasPrep';
import { PLATFORM_LABEL, SOCIAL_PLATFORMS } from '../utils/socialHandles';

/**
 * What the clip review needs for the extras panel: the brand kit (accent,
 * logo, handles) for the hook and end card, the person's sounds for the music
 * bed, the take's loudness and the host's marks so the preview places the same
 * auto-zoom punches the render will, and whether AI hook writing is set up
 * (it is not until ANTHROPIC_API_KEY is added; the panel says so calmly and
 * offers suggestions read from the clip's own sentences instead).
 */

export interface ExtrasReview {
  ai: { available: boolean };
  brand: { accent: string; logo: string | null; handles: Array<{ platform: string; label: string; handle: string }> };
  sounds: Array<{ file: string; name: string; duration: number }>;
  /** Loudness 0..1 from `levelsFrom` (SOURCE seconds), `levelsPerSec` a second; null when not measured. */
  levels: number[] | null;
  levelsFrom: number;
  levelsPerSec: number;
  /** The host's marks, SOURCE seconds. */
  marks: number[];
}

interface ReviewClip { userId: unknown; recordingId: unknown; markSec?: number }

export async function extrasReview(clip: ReviewClip, from: number, to: number): Promise<ExtrasReview> {
  const userId = String(clip.userId);
  const recordingId = String(clip.recordingId);
  const start = Math.max(0, from);
  const [kit, sounds, levels, marks] = await Promise.all([
    clipBrandKit(userId),
    SoundFile.find({ userId }).select('file name duration').sort({ createdAt: -1 }).limit(200).lean<Array<{ file: string; name: string; duration: number }>>(),
    audiogramLevels(recordingId, start, to),
    takeMarks(recordingId, clip.markSec),
  ]);
  const handles = SOCIAL_PLATFORMS.filter((p) => kit.handles[p]).map((p) => ({ platform: p, label: PLATFORM_LABEL[p], handle: kit.handles[p] as string }));
  return {
    ai: { available: llmAvailable() },
    brand: { accent: kit.accent, logo: logoKey(kit.logo) ? kit.logo : null, handles },
    sounds: sounds.map((s) => ({ file: s.file, name: s.name, duration: s.duration })),
    levels, levelsFrom: start, levelsPerSec: LEVELS_PER_SEC, marks,
  };
}

/** The music a request names is one of the person's own sounds. */
export async function ownsSound(userId: string, file: string): Promise<boolean> {
  return Boolean(await SoundFile.exists({ userId, file }));
}
