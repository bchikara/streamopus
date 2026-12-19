import fs from 'fs';
import { runFfmpeg } from './ffmpegRun';
import { ffmetadata, type FileChapter } from './planChapters';

/**
 * The last steps of the small exports, each from a file the export pipeline
 * already made (so they show exactly what a video export shows): chapters
 * written into a finished MP4, M4A or MP3, a subtitle track in an MP4, a
 * still frame as PNG, and a GIF.
 */

export interface ExtraContext { signal: AbortSignal; workDir: string }

const BASE = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-y'];

/** Writes `chapters` into `file` in place (streams copied, nothing encoded again). Nothing happens without chapters. */
export async function addChapters(file: string, chapters: FileChapter[], format: 'mp4' | 'mov' | 'webm' | 'm4a' | 'mp3', ctx: ExtraContext): Promise<void> {
  if (chapters.length === 0) return;
  const meta = `${file}.chapters.txt`;
  const part = `${file}.chaptered`;
  fs.writeFileSync(meta, ffmetadata(chapters));
  try {
    await runFfmpeg([
      // Picture and sound only: a chapter track already in the file would be copied as a second one.
      ...BASE, '-i', file, '-f', 'ffmetadata', '-i', meta, '-map', '0:v?', '-map', '0:a?', '-map_metadata', '0', '-map_chapters', '1', '-c', 'copy',
      // MP3: ID3v2.3 CHAP frames are what podcast apps read; MP4/M4A: the chapter track and Nero chapters, sound moved to the front for streaming.
      // WebM: Matroska chapters.
      ...(format === 'mp3' ? ['-id3v2_version', '3', '-f', 'mp3'] : format === 'webm' ? ['-f', 'webm'] : ['-movflags', '+faststart', '-f', format === 'm4a' ? 'ipod' : format]),
      part,
    ], ctx);
    fs.renameSync(part, file);
  } finally {
    fs.rmSync(meta, { force: true });
    fs.rmSync(part, { force: true });
  }
}

/**
 * Adds a subtitle track to the MP4 `file` in place, the way chapters are added: picture, sound and
 * chapters copied, the SRT turned into MP4's own text format (mov_text, tx3g), which QuickTime, VLC, the
 * iOS and Android players and most TVs list under subtitles. ffmpeg marks the only text track as
 * enabled (MP4 has no way to say "present but off" that players agree on); whether it shows at once is
 * the player's choice. `language`: ISO 639-2 (subtitleFile.ts trackLanguage). A MOV takes the same text track; a
 * WebM takes WebVTT (`codec` and `container` from codecs.ts).
 */
export async function addSubtitles(file: string, srt: string, language: string, ctx: ExtraContext, codec = 'mov_text', container: 'mp4' | 'mov' | 'webm' = 'mp4'): Promise<void> {
  if (!srt.trim()) return;
  const subs = `${file}.subs.srt`;
  const part = `${file}.subtitled`;
  fs.writeFileSync(subs, srt);
  try {
    await runFfmpeg([
      ...BASE, '-i', file, '-f', 'srt', '-i', subs, '-map', '0:v?', '-map', '0:a?', '-map', '1:0', '-map_metadata', '0', '-map_chapters', '0',
      '-c', 'copy', '-c:s', codec, '-metadata:s:s:0', `language=${language}`, '-metadata:s:s:0', 'handler_name=Captions',
      ...(container === 'webm' ? ['-f', 'webm'] : ['-movflags', '+faststart', '-f', container]), part,
    ], ctx);
    fs.renameSync(part, file);
  } finally {
    fs.rmSync(subs, { force: true });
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
