import fs from 'fs';
import { runFfmpeg } from './ffmpegRun';
import { ffmetadata, type FileChapter } from './planChapters';

/**
 * The last steps of the small exports, each from a file the export pipeline
 * already made (so they show exactly what a video export shows): chapters
 * written into a finished MP4, M4A or MP3, a still frame as PNG, and a GIF.
 */

export interface ExtraContext { signal: AbortSignal; workDir: string }

const BASE = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-y'];

/** Writes `chapters` into `file` in place (streams copied, nothing encoded again). Nothing happens without chapters. */
export async function addChapters(file: string, chapters: FileChapter[], format: 'mp4' | 'm4a' | 'mp3', ctx: ExtraContext): Promise<void> {
  if (chapters.length === 0) return;
  const meta = `${file}.chapters.txt`;
  const part = `${file}.chaptered`;
  fs.writeFileSync(meta, ffmetadata(chapters));
  try {
    await runFfmpeg([
      // Picture and sound only: a chapter track already in the file would be copied as a second one.
      ...BASE, '-i', file, '-f', 'ffmetadata', '-i', meta, '-map', '0:v?', '-map', '0:a?', '-map_metadata', '0', '-map_chapters', '1', '-c', 'copy',
      // MP3: ID3v2.3 CHAP frames are what podcast apps read; MP4/M4A: the chapter track and Nero chapters, sound moved to the front for streaming.
      ...(format === 'mp3' ? ['-id3v2_version', '3', '-f', 'mp3'] : ['-movflags', '+faststart', '-f', format === 'm4a' ? 'ipod' : 'mp4']),
      part,
    ], ctx);
    fs.renameSync(part, file);
  } finally {
    fs.rmSync(meta, { force: true });
    fs.rmSync(part, { force: true });
  }
}

/** The one frame of `video` as a PNG at its full size. */
export async function stillFrom(video: string, out: string, ctx: ExtraContext): Promise<void> {
  await runFfmpeg([...BASE, '-i', video, '-frames:v', '1', '-c:v', 'png', '-f', 'image2', '-update', '1', out], ctx);
}

/**
 * A GIF from `video` (already at the GIF's frame rate): scaled to `width`, one 256-colour palette made
 * for this clip (palettegen, only what moves counted) and light ordered dithering, which keeps the file
 * small and avoids the crawling noise of error diffusion. Loops for ever, as GIFs are expected to.
 */
export async function gifFrom(video: string, out: string, width: number, ctx: ExtraContext): Promise<void> {
  const graph = `[0:v]scale=${width}:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`;
  await runFfmpeg([...BASE, '-i', video, '-filter_complex', graph, '-an', '-loop', '0', '-f', 'gif', out], ctx);
}
