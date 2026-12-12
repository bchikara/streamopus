import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { ffArgs } from '../utils/ffmpegInput';
import type { Span } from '../utils/recordSelection';

/**
 * Left-out stretches of an assembled take stream (rec-selective-mixminus; utils/recordSelection.ts streamPlan):
 * the picture black and/or the sound silent from the moment someone was left out until they were let back in,
 * so the track keeps the take's length and stays in sync with everyone else. One re-encode (H.264 + AAC, or AAC
 * alone), written next to the input so the caller's clean-up of the stitch folder removes it too.
 * Checked by services/__checks__/take-blank.check.ts (real ffmpeg: black and silent where asked, untouched elsewhere).
 */

const execFileAsync = promisify(execFile);
const FFMPEG_MAX_BUFFER = 64 * 1024 * 1024;

/** An ffmpeg `enable` expression true inside any of the spans (an open end runs past the file's end). */
export function enableExpr(spans: readonly Span[], durationSec: number): string {
  const end = (b: number) => (Number.isFinite(b) ? b : durationSec + 1);
  return spans.map(([a, b]) => `between(t,${a.toFixed(3)},${end(b).toFixed(3)})`).join('+');
}

export interface BlankInput { path: string; hasVideo: boolean; hasAudio: boolean; durationSec: number }

/** The arguments of the blanking pass (pure, for the check). */
export function blankArgs(input: BlankInput, video: readonly Span[], audio: readonly Span[], outputPath: string): string[] {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', input.path];
  if (input.hasVideo) {
    const vf = video.length ? `drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='${enableExpr(video, input.durationSec)}'` : 'null';
    args.push('-map', '0:v:0', '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p');
  }
  if (input.hasAudio) {
    const af = audio.length ? `volume=0:enable='${enableExpr(audio, input.durationSec)}'` : 'anull';
    args.push('-map', '0:a:0', '-af', af, '-c:a', 'aac', '-b:a', '160k');
  }
  args.push('-movflags', '+faststart', outputPath);
  return args;
}

/** Blanks the stretches; returns the new file (same folder as the input) and its type. */
export async function blankSpans(input: BlankInput, video: readonly Span[], audio: readonly Span[]): Promise<{ outputPath: string; mimeType: string; size: number }> {
  const outputPath = path.join(path.dirname(input.path), `blanked.${input.hasVideo ? 'mp4' : 'm4a'}`);
  await execFileAsync('ffmpeg', ffArgs('ffmpeg', blankArgs(input, video, audio, outputPath)), { maxBuffer: FFMPEG_MAX_BUFFER });
  return { outputPath, mimeType: input.hasVideo ? 'video/mp4' : 'audio/mp4', size: fs.statSync(outputPath).size };
}
