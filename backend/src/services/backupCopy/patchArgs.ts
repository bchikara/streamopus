import type { TimelinePiece } from './plan';
import { colourArgs, colourFilter, colourMovflags, type VideoColour } from '../media/colourTags';

/**
 * The ffmpeg command that joins a person's own file and their backup files
 * along a timeline (plan.ts buildTimeline). Each local or backup piece is its
 * own input, cut at the input (-ss/-t: fast, no decoding of the rest), so no
 * stream is read twice in the graph. Every piece is fitted into one frame
 * (letterboxed, never stretched) and one sound format; blanks are black and
 * silence. Pure, so __checks__/backup-plan.check.ts runs it.
 */

export interface PatchInput {
  /** The person's own stitched file (null when nothing of theirs arrived). */
  localPath: string | null;
  backupPaths: string[];
  /** What each source holds; a source without sound or picture gets silence or black. */
  has: { local: { video: boolean; audio: boolean }; backup: Array<{ video: boolean; audio: boolean }> };
  /** The output's frame and rate (the person's own file's: a 60 fps take stays 60); null for a sound-only output. */
  frame: { width: number; height: number; fps?: number } | null;
  /** The picture's colour tags (the person's own file's, else the backup's), kept on the output (media/colourTags.ts). */
  colour?: VideoColour;
}

const num = (n: number): string => String(Math.round(n * 1000) / 1000);

interface Built { inputs: string[]; parts: string[]; labels: string[] }

function addBlank(b: Built, i: number, d: number, frame: PatchInput['frame']): void {
  if (frame) { b.parts.push(`color=c=black:s=${frame.width}x${frame.height}:r=${frame.fps ?? 30}:d=${num(d)}[v${i}]`); b.labels.push(`[v${i}]`); }
  b.parts.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${num(d)}[a${i}]`);
  b.labels.push(`[a${i}]`);
}

function addSource(b: Built, i: number, path: string, from: number, to: number, has: { video: boolean; audio: boolean }, frame: PatchInput['frame']): void {
  const input = b.inputs.filter((x) => x === '-i').length;
  const d = to - from;
  b.inputs.push('-ss', num(from), '-t', num(d), '-i', path);
  if (frame) {
    b.parts.push(has.video
      ? `[${input}:v]setpts=PTS-STARTPTS,scale=${frame.width}:${frame.height}:force_original_aspect_ratio=decrease,pad=${frame.width}:${frame.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${frame.fps ?? 30},trim=duration=${num(d)}[v${i}]`
      : `color=c=black:s=${frame.width}x${frame.height}:r=${frame.fps ?? 30}:d=${num(d)}[v${i}]`);
    b.labels.push(`[v${i}]`);
  }
  // apad + atrim: a source whose sound ends early still fills its stretch, so the picture and sound stay together.
  b.parts.push(has.audio
    ? `[${input}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${num(d)}[a${i}]`
    : `anullsrc=r=48000:cl=stereo,atrim=duration=${num(d)}[a${i}]`);
  b.labels.push(`[a${i}]`);
}

/** ffmpeg arguments writing `outputPath` (MP4 with a frame, M4A without). */
export function buildPatchArgs(timeline: ReadonlyArray<TimelinePiece>, input: PatchInput, outputPath: string): string[] {
  if (!timeline.length) throw new Error('Nothing to join');
  const b: Built = { inputs: [], parts: [], labels: [] };
  timeline.forEach((p, i) => {
    if (p.src === 'blank') return addBlank(b, i, p.durationSec, input.frame);
    if (p.src === 'local') {
      if (!input.localPath) throw new Error('The timeline uses a local file that is not there');
      return addSource(b, i, input.localPath, p.fromSec, p.toSec, input.has.local, input.frame);
    }
    const path = input.backupPaths[p.piece];
    if (!path) throw new Error(`The timeline uses backup file ${p.piece}, which is not there`);
    return addSource(b, i, path, p.fromSec, p.toSec, input.has.backup[p.piece] ?? { video: true, audio: true }, input.frame);
  });
  const v = input.frame ? 1 : 0;
  const tag = v ? colourFilter(input.colour) : null;
  b.parts.push(`${b.labels.join('')}concat=n=${timeline.length}:v=${v}:a=1${v ? (tag ? '[vc]' : '[v]') : ''}[a]`);
  if (tag) b.parts.push(`[vc]${tag}[v]`);
  const args = ['-hide_banner', '-loglevel', 'error', '-y', ...b.inputs, '-filter_complex', b.parts.join(';')];
  if (input.frame) args.push('-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', ...colourArgs(input.colour));
  args.push('-map', '[a]', '-c:a', 'aac', '-b:a', '160k', '-movflags', input.frame ? colourMovflags(input.colour) : '+faststart', outputPath);
  return args;
}
