import type { IClip, IClipRender } from '../models/Clip';
import { R2FileManager } from './r2Service';
import { audiogramSound, imageKey } from './audiogramSource';
import { renderAudiogram, AUDIOGRAM_RENDERER_VERSION } from './audiogramRenderService';
import { captionWordsFor, writeCaptionFile } from './clipCaptionFile';
import { clipBrandKit } from './clipExtrasPrep';
import { renderMatches, rendersOf, targetsOf } from './clipFormatService';
import type { EffectiveClip } from './clipAdjustService';
import { AUDIOGRAM_ASPECTS, DEFAULT_AUDIOGRAM, audiogramLook } from '../utils/audiogram';

/**
 * The render queue's audiogram branch (queues/clipRenderQueue.ts): pulls the
 * take's sound and the background picture once, makes every shape not
 * already made with the same range, captions and look, and uploads each.
 * `made` collects temp files and new keys for the queue's cleanup.
 */

export interface Made { paths: string[]; keys: string[] }

/** Downloads the sound files and the picture; the picture is skipped (plain colour) when it is gone. */
async function pullInputs(clip: IClip, made: Made): Promise<{ voices: string[]; image: string | null }> {
  const sound = await audiogramSound(String(clip.recordingId));
  if (!sound.s3Keys.length) throw new Error('This take has no sound to make an audiogram from');
  const voices: string[] = [];
  for (const key of sound.s3Keys) {
    const local = await R2FileManager.downloadFromR2(key);
    made.paths.push(local);
    voices.push(local);
  }
  const key = clip.audiogram?.image ? imageKey(clip.audiogram.image) : null;
  let image: string | null = null;
  if (key) {
    try {
      image = await R2FileManager.downloadFromR2(key);
      made.paths.push(image);
    } catch {
      image = null;
    }
  }
  return { voices, image };
}

export async function renderAudiogramShapes(clip: IClip, cut: EffectiveClip, made: Made, onProgress: (f: number) => void): Promise<IClipRender[]> {
  const style = clip.audiogram ?? DEFAULT_AUDIOGRAM;
  const shapes = AUDIOGRAM_ASPECTS.filter((a) => style.formats.includes(a));
  const existing = rendersOf(clip);
  const look = audiogramLook(style);
  const todo = shapes.filter((aspect) => {
    const old = existing.find((r) => r.aspect === aspect);
    return !(old && renderMatches(old, cut) && old.rendererVersion === AUDIOGRAM_RENDERER_VERSION);
  });
  const inputs = todo.length ? await pullInputs(clip, made) : { voices: [], image: null };
  const words = todo.length && cut.captions !== 'off' ? await captionWordsFor(String(clip.recordingId)) : [];
  const accent = words.length ? (await clipBrandKit(String(clip.userId))).accent : null;
  const renders: IClipRender[] = [];
  for (const [i, aspect] of shapes.entries()) {
    const old = existing.find((r) => r.aspect === aspect);
    if (!todo.includes(aspect) && old) { renders.push(old); continue; }
    const captionsPath = writeCaptionFile(words, cut, aspect, targetsOf(clip), accent);
    if (captionsPath) made.paths.push(captionsPath);
    const rendered = await renderAudiogram({
      voicePaths: inputs.voices, imagePath: inputs.image, startSec: cut.startSec, endSec: cut.endSec, aspect, style, captionsPath,
      onProgress: (f) => onProgress((i + f) / shapes.length),
    });
    made.paths.push(rendered.outputPath);
    const { key, url } = await R2FileManager.uploadToR2(rendered.outputPath, 'video');
    made.keys.push(key);
    renders.push({
      aspect, s3Key: key, url, size: rendered.size, width: rendered.width, height: rendered.height,
      startSec: cut.startSec, endSec: cut.endSec, cropBias: cut.cropBias, rendererVersion: AUDIOGRAM_RENDERER_VERSION,
      captions: cut.captions, look,
    });
  }
  return renders;
}
