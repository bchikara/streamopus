import { execFile } from 'child_process';
import { promisify } from 'util';
import { ffArgs } from '../../utils/ffmpegInput';

const execFileAsync = promisify(execFile);

/**
 * The colour tags every H.264 file we write from a camera recording carries, so every player reads the numbers the
 * way the camera meant them.
 *
 * Chrome's MediaRecorder WebM is BT.601 limited range and names only its matrix (smpte170m) and range (tv). Players
 * guess the rest differently. ffmpeg (the export) reads an untagged picture as BT.601. Linux Chrome reads an H.264 file
 * as BT.709 unless the primaries and transfer are set as well, even when the matrix says smpte170m (measured
 * 2026-12-04, Chromium 156: fake-camera green 0,136,0 drawn as 0,77,0). With all four set it draws 0,136,0, like macOS
 * Chrome and ffmpeg. So a re-encode keeps the source's tags and fills in the primaries and transfer its matrix implies:
 * - on the frames, as the last filter step (`setparams`): ffmpeg 7+ takes an encoder's colour from the frames and
 *   drops `-color_primaries` / `-color_trc` given only as output options when the frames say "unknown";
 * - as output options (the H.264 header) and, with `+write_colr`, in the MP4's colr box.
 * A source that says nothing gets nothing: guessing would change what the export reads.
 */

export interface VideoColour { space?: string; range?: string; primaries?: string; transfer?: string }
/** ffprobe's stream fields. */
export interface ColourFields { color_space?: string; color_range?: string; color_primaries?: string; color_transfer?: string }

const known = (v: string | undefined): string | undefined => (v && v !== 'unknown' && v !== 'unspecified' && v !== 'reserved' ? v : undefined);

/** The tags a stream states, or undefined when it states none. */
export function colourOf(s: ColourFields): VideoColour | undefined {
  const c = { space: known(s.color_space), range: known(s.color_range), primaries: known(s.color_primaries), transfer: known(s.color_transfer) };
  const set = Object.fromEntries(Object.entries(c).filter(([, x]) => x !== undefined)) as VideoColour;
  return Object.keys(set).length ? set : undefined;
}

/** The primaries and transfer a matrix implies, for a file that names only its matrix. */
const IMPLIED: Record<string, { primaries: string; transfer: string }> = {
  smpte170m: { primaries: 'smpte170m', transfer: 'smpte170m' },
  bt470bg: { primaries: 'bt470bg', transfer: 'smpte170m' },
  bt709: { primaries: 'bt709', transfer: 'bt709' },
};

/** The source's tags with the primaries and transfer its matrix implies filled in. */
export function fullColour(c: VideoColour | undefined): VideoColour | undefined {
  if (!c) return undefined;
  const implied = c.space ? IMPLIED[c.space] : undefined;
  const out: VideoColour = { ...c };
  const primaries = c.primaries ?? implied?.primaries;
  const transfer = c.transfer ?? implied?.transfer;
  if (primaries) out.primaries = primaries;
  if (transfer) out.transfer = transfer;
  return out;
}

/** The last filter step setting the tags on the frames, or null for a source that states none. */
export function colourFilter(source: VideoColour | undefined): string | null {
  const c = fullColour(source);
  if (!c) return null;
  const set = [
    c.space ? `colorspace=${c.space}` : '',
    c.primaries ? `color_primaries=${c.primaries}` : '',
    c.transfer ? `color_trc=${c.transfer}` : '',
    c.range ? `range=${c.range}` : '',
  ].filter(Boolean);
  return set.length ? `setparams=${set.join(':')}` : null;
}

/** A filter chain with the colour step appended (unchanged for a source that states none). */
export const withColour = (chain: string, source: VideoColour | undefined): string => {
  const f = colourFilter(source);
  return f ? `${chain},${f}` : chain;
};

/** The same tags as output options. */
export function colourArgs(source: VideoColour | undefined): string[] {
  const c = fullColour(source);
  if (!c) return [];
  return [
    ...(c.space ? ['-colorspace', c.space] : []),
    ...(c.range ? ['-color_range', c.range] : []),
    ...(c.primaries ? ['-color_primaries', c.primaries] : []),
    ...(c.transfer ? ['-color_trc', c.transfer] : []),
  ];
}

/** MP4 flags: `base` plus the colr box when there are tags to write. */
export const colourMovflags = (source: VideoColour | undefined, base = '+faststart'): string => (fullColour(source) ? `${base}+write_colr` : base);

/** The first picture's tags (ffprobe on a path or link; `inputArgs` go before it), or undefined when it states none or cannot be read. */
export async function probeColour(input: string, inputArgs: string[] = []): Promise<VideoColour | undefined> {
  try {
    const { stdout } = await execFileAsync('ffprobe', ffArgs('ffprobe', ['-v', 'error', ...inputArgs, '-select_streams', 'v:0', '-show_entries', 'stream=color_space,color_range,color_primaries,color_transfer', '-of', 'json', input]), { timeout: 60_000 });
    const s = (JSON.parse(stdout) as { streams?: ColourFields[] }).streams?.[0];
    return s ? colourOf(s) : undefined;
  } catch {
    return undefined;
  }
}
