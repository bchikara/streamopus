import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Export } from '../../models/Project';
import { downloadFromR2, putFileStreamed } from '../r2Service';
import { logger } from '../../utils/logger';
import { ffArgs } from '../../utils/ffmpegInput';

/**
 * Writes a cover into a podcast episode's file, as the attached picture
 * players and podcast hosts read (ID3 APIC in MP3, `covr` in M4A). The sound
 * is copied, not re-encoded. Other formats (WAV) cannot carry one; the cover
 * is still the export's thumbnail.
 */

const TIMEOUT_MS = 5 * 60_000;

/** ffmpeg arguments that put `cover` into `audio` as its picture, sound untouched. */
export function embedArgs(audio: string, cover: string, out: string, format: 'mp3' | 'm4a'): string[] {
  const common = ['-hide_banner', '-loglevel', 'error', '-y', '-i', audio, '-i', cover, '-map', '0:a', '-map', '1:v', '-c:a', 'copy', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic', '-map_metadata', '0'];
  return format === 'mp3'
    ? [...common, '-id3v2_version', '3', '-metadata:s:v', 'title=Episode image', '-metadata:s:v', 'comment=Cover (front)', out]
    : [...common, '-movflags', '+faststart', out];
}

function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ffArgs('ffmpeg', args), { timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (error, _out, stderr) => {
      if (error) reject(new Error(String(stderr).trim().slice(-300) || error.message));
      else resolve();
    });
  });
}

/** Puts the cover into the episode's file in storage. False (and logged) when it could not. */
export async function embedEpisodeImage(exportId: string, audio: { key: string; index: number; format: 'mp3' | 'm4a' | 'other' }, coverJpg: Buffer): Promise<boolean> {
  if (audio.format === 'other') return false;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-episode-'));
  let local: string | null = null;
  try {
    local = await downloadFromR2(audio.key);
    const cover = path.join(dir, 'cover.jpg');
    fs.writeFileSync(cover, coverJpg);
    const out = path.join(dir, `episode.${audio.format}`);
    await ffmpeg(embedArgs(local, cover, out, audio.format));
    const size = await putFileStreamed(audio.key, out, audio.format === 'mp3' ? 'audio/mpeg' : 'audio/mp4');
    await Export.updateOne({ _id: exportId }, { $set: { [`files.${audio.index}.sizeBytes`]: size, sizeBytes: size } });
    return true;
  } catch (error) {
    logger.warn('Episode image not written into the file', { exportId, error: (error as Error).message });
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    if (local) fs.rmSync(local, { force: true });
  }
}
