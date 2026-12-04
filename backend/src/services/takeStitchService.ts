import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';
import { countedFps, outputFps, streamFps } from './media/frameRate';
import { ffArgs } from '../utils/ffmpegInput';

const execFileAsync = promisify(execFile);

/**
 * Joins the segments of one studio take into a single file.
 *
 * A take is recorded as one segment per stretch of live media: whenever a
 * track dies (reconnect, device switch, permission revoked) the recorder closes
 * the segment and opens a new one when media returns. See
 * docs/STUDIO_FUNCTIONAL_GAPS.md S-1.
 *
 * Reference: Riverside / Zencastr assemble per-participant takes from pieces
 * server-side; the browser only ever records and uploads.
 *
 * Two traps this module exists to avoid:
 *   1. ffmpeg's `concat:` PROTOCOL is byte-level and only valid for formats like
 *      MPEG-TS. Fed WebM it writes a file holding only the first segment and
 *      exits 0. We use the concat DEMUXER (list file) instead.
 *   2. ffmpeg's exit code is not proof of media. Every output is measured, and
 *      a result much shorter than its inputs is rejected rather than uploaded.
 */

export interface SegmentProbe {
  path: string;
  durationSec: number;
  video?: { codec: string; width: number; height: number };
  audio?: { codec: string; sampleRate: number; channels: number };
  /** The file's video and audio streams in container order, e.g. "video,audio". */
  order?: string;
  /**
   * Frames a second of the picture. Kept out of `video` on purpose: a stream
   * copy does not depend on it, and a variable-rate WebM reads slightly
   * differently segment to segment.
   */
  fps?: number;
  /**
   * How the picture's numbers are to be read (ffprobe names, e.g. smpte170m / tv), when the file says. Kept out of
   * `video` like `fps`: a stream copy keeps the file's own tags.
   */
  colour?: { space?: string; range?: string; primaries?: string; transfer?: string };
}

export interface StitchedTake {
  outputPath: string;
  durationSec: number;
  size: number;
  mimeType: string;
  /** 'copy' = no re-encode (segments matched); 'reencode' = parameters differed. */
  mode: 'copy' | 'reencode';
  segmentCount: number;
  /** False for e.g. a screen share recorded without system audio. */
  hasAudio: boolean;
  /** The picture's size (every segment is fitted to the first one's), when there is a picture. */
  width?: number;
  height?: number;
  /** Frames a second of the output picture (a 60 fps take stays 60 fps). */
  fps?: number;
  /** Stretches holding real media, on the take's clock (holes filled with black and silence are left out). */
  covered: Array<{ fromSec: number; toSec: number }>;
}

/**
 * How far a segment may sit from its real place on the take's clock before
 * the hole in front of it is filled. Below this the difference is timestamp
 * noise (recorder start-up, container rounding). Segments are placed against
 * the take's clock, not against each other, so what is left unfilled never
 * adds up (see gapsBetween).
 */
export const SYNC_TOLERANCE_SEC = 0.02;
/**
 * A hole between segments shorter than this is a segment rotation (the
 * recorder flushing one segment before the next opens): the last picture is
 * held over it. A longer one is lost media and shows black.
 */
export const HOLD_PICTURE_MAX_SEC = 0.5;
/** ffprobe / ffmpeg processes run at once while measuring segments. */
const PROBE_CONCURRENCY = 4;

/** Output may differ from the input sum by container rounding, never by a segment. */
const DURATION_TOLERANCE_SEC = 1.5;
const DURATION_TOLERANCE_RATIO = 0.05;
const FFMPEG_MAX_BUFFER = 64 * 1024 * 1024;

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  sample_rate?: string;
  channels?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  color_space?: string;
  color_range?: string;
  color_primaries?: string;
  color_transfer?: string;
}

/**
 * MediaRecorder WebM often has no duration in its header, so ffprobe reports
 * N/A. Remuxing to the null muxer reads every packet and reports the real end
 * time; with `-c copy` it costs I/O, not an encode.
 */
async function measureDurationSec(filePath: string): Promise<number> {
  const { stderr } = await execFileAsync(
    'ffmpeg',
    ffArgs('ffmpeg', ['-hide_banner', '-nostats', '-progress', 'pipe:2', '-i', filePath, '-map', '0', '-c', 'copy', '-f', 'null', '-']),
    { maxBuffer: FFMPEG_MAX_BUFFER },
  );
  const matches = [...stderr.matchAll(/out_time_us=(\d+)/g)];
  const last = matches.length ? Number(matches[matches.length - 1][1]) : 0;
  return last / 1_000_000;
}

export async function probeSegment(filePath: string): Promise<SegmentProbe> {
  const { stdout } = await execFileAsync('ffprobe', ffArgs('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,sample_rate,channels,r_frame_rate,avg_frame_rate,color_space,color_range,color_primaries,color_transfer',
    '-of', 'json', filePath,
  ]));
  const parsed = JSON.parse(stdout) as { format?: { duration?: string }; streams?: FfprobeStream[] };
  const streams = parsed.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video');
  const a = streams.find((s) => s.codec_type === 'audio');

  const headerDuration = Number(parsed.format?.duration);
  const durationSec = Number.isFinite(headerDuration) && headerDuration > 0
    ? headerDuration
    : await measureDurationSec(filePath);

  const fps = v ? streamFps(v) ?? await countFps(filePath, durationSec) : undefined;
  const colour = v ? colourOf(v) : undefined;
  return {
    path: filePath,
    durationSec,
    ...(fps ? { fps } : {}),
    ...(colour ? { colour } : {}),
    order: streams.map((s) => s.codec_type).filter((t) => t === 'video' || t === 'audio').join(','),
    video: v ? { codec: String(v.codec_name), width: Number(v.width), height: Number(v.height) } : undefined,
    audio: a ? { codec: String(a.codec_name), sampleRate: Number(a.sample_rate), channels: Number(a.channels) } : undefined,
  };
}

const known = (v: string | undefined): string | undefined => (v && v !== 'unknown' && v !== 'unspecified' && v !== 'reserved' ? v : undefined);

function colourOf(v: FfprobeStream): SegmentProbe['colour'] {
  const c = { space: known(v.color_space), range: known(v.color_range), primaries: known(v.color_primaries), transfer: known(v.color_transfer) };
  const set = Object.fromEntries(Object.entries(c).filter(([, x]) => x !== undefined)) as NonNullable<SegmentProbe['colour']>;
  return Object.keys(set).length ? set : undefined;
}

/** The primaries and transfer a matrix implies, for a file that names only its matrix (Chrome's WebM: smpte170m). */
const IMPLIED: Record<string, { primaries: string; transfer: string }> = {
  smpte170m: { primaries: 'smpte170m', transfer: 'smpte170m' },
  bt470bg: { primaries: 'bt470bg', transfer: 'smpte170m' },
  bt709: { primaries: 'bt709', transfer: 'bt709' },
};

/**
 * The colour a re-encoded picture is tagged with: the first segment's own (the filters only scale, pad and pace, so
 * the numbers keep their meaning), with the primaries and transfer its matrix implies filled in when the file leaves
 * them out. Without tags players guess differently: Chrome reads an untagged H.264 picture as BT.709 while ffmpeg
 * (the export) reads it as BT.601, so a BT.601 camera looked different in the editor than in the export. The matrix
 * alone is not enough either: Linux Chrome (measured 2026-12-04, Chrome 156/158) ignores a BT.601 matrix whose
 * primaries and transfer are unspecified and decodes the picture as BT.709 (Chrome's fake-camera green 0,136,0 drawn
 * as 0,77,0); with all four set it draws 0,136,0 like macOS Chrome and ffmpeg. Copy keeps the file's tags as they are.
 */
export function takeColour(probes: SegmentProbe[]): SegmentProbe['colour'] {
  const c = probes.find((p) => p.video && p.colour)?.colour;
  if (!c) return undefined;
  const implied = c.space ? IMPLIED[c.space] : undefined;
  return { ...c, primaries: c.primaries ?? implied?.primaries, transfer: c.transfer ?? implied?.transfer };
}

/**
 * The tags as a last filter step. ffmpeg 7+ takes an encoder's colour from the frames and drops `-color_primaries`
 * / `-color_trc` given only as output options when the frames say "unknown", so the frames themselves carry them.
 */
export function colourFilter(probes: SegmentProbe[]): string | null {
  const c = takeColour(probes);
  if (!c) return null;
  const set = [
    c.space ? `colorspace=${c.space}` : '',
    c.primaries ? `color_primaries=${c.primaries}` : '',
    c.transfer ? `color_trc=${c.transfer}` : '',
    c.range ? `range=${c.range}` : '',
  ].filter(Boolean);
  return set.length ? `setparams=${set.join(':')}` : null;
}

/** The same tags as output options (the H.264 header and, with `+write_colr`, the MP4's colr box). */
export function colourArgs(probes: SegmentProbe[]): string[] {
  const c = takeColour(probes);
  if (!c) return [];
  return [
    ...(c.space ? ['-colorspace', c.space] : []),
    ...(c.range ? ['-color_range', c.range] : []),
    ...(c.primaries ? ['-color_primaries', c.primaries] : []),
    ...(c.transfer ? ['-color_trc', c.transfer] : []),
  ];
}

/** A header with no usable rate: count the picture's packets (demux only, no decode). */
async function countFps(filePath: string, durationSec: number): Promise<number | undefined> {
  try {
    const { stdout } = await execFileAsync('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', filePath]));
    return countedFps(Number(stdout.trim()), durationSec);
  } catch {
    return undefined;
  }
}

const isPcm = (p: SegmentProbe): boolean => (p.audio?.codec ?? '').startsWith('pcm_');

/** Stream-copy is only safe when every segment has the same streams with the same parameters. */
export function canStreamCopy(probes: SegmentProbe[]): boolean {
  const [first, ...rest] = probes;
  if (!first) return false;
  const sig = (p: SegmentProbe) => JSON.stringify([p.video ?? null, p.audio ?? null]);
  const firstSig = sig(first);
  return rest.every((p) => sig(p) === firstSig);
}

/** Container chosen from the codecs, so a copy never has to change codec to fit. */
function copyContainer(probe: SegmentProbe): { ext: string; mimeType: string } {
  // Lossless WAV takes stay WAV (PCM in any other container would be odd for editors).
  if (!probe.video && isPcm(probe)) return { ext: 'wav', mimeType: 'audio/wav' };
  const isMp4Family = ['h264', 'hevc', 'aac'].includes(probe.video?.codec ?? probe.audio?.codec ?? '');
  if (probe.video) return isMp4Family ? { ext: 'mp4', mimeType: 'video/mp4' } : { ext: 'webm', mimeType: 'video/webm' };
  return isMp4Family ? { ext: 'm4a', mimeType: 'audio/mp4' } : { ext: 'webm', mimeType: 'audio/webm' };
}

/**
 * Chrome's WebM muxer adds tracks in the order their first frames arrive, so one
 * segment can hold video then audio and the next audio then video. The concat
 * demuxer joins streams by index, which would pour one segment's sound into the
 * other's picture (the output then stops at the first segment). When the orders
 * differ, every segment is remuxed (no re-encode) to video first, then audio.
 */
async function inOneStreamOrder(probes: SegmentProbe[], workDir: string, ext: string): Promise<string[]> {
  if (new Set(probes.map((p) => p.order ?? '')).size <= 1) return probes.map((p) => p.path);
  return mapLimit(probes, PROBE_CONCURRENCY, async (p) => {
    const out = path.join(workDir, `ordered-${uuidv4()}.${ext}`);
    await execFileAsync(
      'ffmpeg',
      ffArgs('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', p.path, '-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy', out]),
      { maxBuffer: FFMPEG_MAX_BUFFER },
    );
    return out;
  });
}

async function stitchByCopy(probes: SegmentProbe[], workDir: string, soundOnly = false): Promise<{ outputPath: string; mimeType: string }> {
  const { ext, mimeType } = copyContainer(probes[0]);
  const listPath = path.join(workDir, 'segments.txt');
  const paths = await inOneStreamOrder(probes, workDir, ext);
  // Concat-demuxer list syntax: single quotes, with embedded quotes escaped as '\''.
  fs.writeFileSync(listPath, paths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
  const outputPath = path.join(workDir, `take.${ext}`);
  await execFileAsync(
    'ffmpeg',
    ffArgs('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-map', soundOnly ? '0:a' : '0', '-c', 'copy', outputPath]),
    { maxBuffer: FFMPEG_MAX_BUFFER },
  );
  return { outputPath, mimeType };
}

/** Frames a second of the stitched picture, or undefined for sound only. */
function pictureFps(probes: SegmentProbe[]): number | undefined {
  return probes.some((p) => p.video) ? outputFps(probes.map((p) => (p.video ? p.fps : undefined))) : undefined;
}

/**
 * Seconds of lost media before each segment, so each one lands at its real
 * place on the take's clock (`startsMs`, from the take's start). Padding keeps
 * a participant's track as long as the take, so after a reconnect they stay
 * in sync with everyone else instead of running early. Before the first
 * segment the gap is its own start: someone who joined or came back (page
 * refresh) after the take began starts at their real place on the timeline.
 *
 * Each gap is measured from where the output has reached so far, not from the
 * previous segment's start, so a hole too small to fill is carried into the
 * next one instead of lost: a guest whose camera rotated segments 100 ms apart
 * used to lose 100 ms per rotation (holes under half a second were dropped)
 * and drift out of sync over a long take. With a picture, gaps are whole
 * frames, so picture and sound get the same filler length.
 */
export function gapsBetween(probes: SegmentProbe[], startsMs?: number[]): number[] {
  if (!startsMs || startsMs.length !== probes.length || startsMs.some((v) => !Number.isFinite(v))) return probes.map(() => 0);
  const fps = pictureFps(probes);
  let at = 0;
  return probes.map((p, i) => {
    const behind = startsMs[i] / 1000 - at;
    const gap = behind > SYNC_TOLERANCE_SEC ? (fps ? Math.round(behind * fps) / fps : Math.round(behind * 1000) / 1000) : 0;
    at += gap + p.durationSec;
    return gap;
  });
}

/** Whether the hole before segment `i` holds the previous picture (a rotation) rather than black. */
const holdsPicture = (gaps: number[], i: number): boolean => i > 0 && (gaps[i] ?? 0) > 0 && (gaps[i] ?? 0) < HOLD_PICTURE_MAX_SEC;

/**
 * Builds the concat filtergraph for segments whose parameters differ or that
 * need gaps filled. Every segment is scaled into the first segment's frame
 * (letterboxed, never stretched); a segment with no audio contributes
 * generated silence, and a gap becomes black and silence of its length, so the
 * audio and video timelines stay the length of the take. The frame rate is the
 * take's own (media/frameRate.ts outputFps): a 60 fps take stays 60 fps, and
 * the picture is never scaled below the first segment's size (4K stays 4K).
 * A short hole between segments (a rotation) holds the previous segment's
 * last picture with silence under it instead of flashing black.
 */
export function buildReencodeFilter(probes: SegmentProbe[], gaps: number[] = []): { filter: string; hasVideo: boolean; hasAudio: boolean } {
  const target = probes.find((p) => p.video)?.video;
  const hasVideo = !!target;
  const hasAudio = probes.some((p) => p.audio);
  const fps = outputFps(probes.map((p) => (p.video ? p.fps : undefined)));
  const parts: string[] = [];
  const labels: string[] = [];
  let pieces = 0;

  probes.forEach((p, i) => {
    const gap = gaps[i] ?? 0;
    if (gap > 0 && !holdsPicture(gaps, i)) {
      if (hasVideo && target) { parts.push(`color=c=black:s=${target.width}x${target.height}:r=${fps}:d=${gap}[gv${i}]`); labels.push(`[gv${i}]`); }
      if (hasAudio) { parts.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${gap}[ga${i}]`); labels.push(`[ga${i}]`); }
      pieces++;
    }
    pieces++;
    // The hole after this segment, when it is a rotation: this segment runs on over it.
    const hold = holdsPicture(gaps, i + 1) ? gaps[i + 1] : 0;
    if (hasVideo && target) {
      const fit = `scale=${target.width}:${target.height}:force_original_aspect_ratio=decrease`;
      const pad = `pad=${target.width}:${target.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}`;
      const held = hold > 0 ? `,tpad=stop_mode=clone:stop=${Math.round(hold * fps)}` : '';
      parts.push(p.video
        ? `[${i}:v]${fit},${pad}${held}[v${i}]`
        : `color=c=black:s=${target.width}x${target.height}:r=${fps}:d=${p.durationSec + hold}[v${i}]`);
      labels.push(`[v${i}]`);
    }
    if (hasAudio) {
      // Exactly the measured length (plus any hold): a decoded Opus segment runs a few ms short of
      // its container's end, which would otherwise pull every later segment early.
      const length = p.durationSec + hold;
      parts.push(p.audio
        ? `[${i}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${length},atrim=duration=${length}[a${i}]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${length}[a${i}]`);
      labels.push(`[a${i}]`);
    }
  });

  const tag = hasVideo ? colourFilter(probes) : null;
  const outs = `${hasVideo ? (tag ? '[vc]' : '[v]') : ''}${hasAudio ? '[a]' : ''}`;
  parts.push(`${labels.join('')}concat=n=${pieces}:v=${hasVideo ? 1 : 0}:a=${hasAudio ? 1 : 0}${outs}`);
  if (tag) parts.push(`[vc]${tag}[v]`);
  return { filter: parts.join(';'), hasVideo, hasAudio };
}

async function stitchByReencode(probes: SegmentProbe[], gaps: number[], workDir: string): Promise<{ outputPath: string; mimeType: string }> {
  const { filter, hasVideo, hasAudio } = buildReencodeFilter(probes, gaps);
  // Lossless audio with a gap filled stays lossless: PCM in WAV, never AAC.
  if (!hasVideo && hasAudio && probes.every(isPcm)) {
    const outputPath = path.join(workDir, 'take.wav');
    const args = ['-hide_banner', '-loglevel', 'error', '-y'];
    probes.forEach((p) => args.push('-i', p.path));
    args.push('-filter_complex', filter, '-map', '[a]', '-c:a', 'pcm_s16le', outputPath);
    await execFileAsync('ffmpeg', ffArgs('ffmpeg', args), { maxBuffer: FFMPEG_MAX_BUFFER });
    return { outputPath, mimeType: 'audio/wav' };
  }
  const ext = hasVideo ? 'mp4' : 'm4a';
  const outputPath = path.join(workDir, `take.${ext}`);
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  probes.forEach((p) => args.push('-i', p.path));
  args.push('-filter_complex', filter);
  // A keyframe every second, as the browser copy of an added file has (media/proxy.ts): the editor plays this file
  // directly, and every seek, scrub and reversed clip decodes from the keyframe before it (x264's default is 250 frames).
  if (hasVideo) args.push('-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-force_key_frames', 'expr:gte(t,n_forced*1)', ...colourArgs(probes));
  if (hasAudio) args.push('-map', '[a]', '-c:a', 'aac', '-b:a', '160k');
  args.push('-movflags', hasVideo && takeColour(probes) ? '+faststart+write_colr' : '+faststart', outputPath);
  await execFileAsync('ffmpeg', ffArgs('ffmpeg', args), { maxBuffer: FFMPEG_MAX_BUFFER });
  return { outputPath, mimeType: hasVideo ? 'video/mp4' : 'audio/mp4' };
}

/** Where each segment sits in the output, after the filled hole before it. */
export function coveredSpans(durations: number[], gaps: number[]): Array<{ fromSec: number; toSec: number }> {
  let at = 0;
  return durations.map((d, i) => {
    at += gaps[i] ?? 0;
    const span = { fromSec: Math.round(at * 1000) / 1000, toSec: Math.round((at + d) * 1000) / 1000 };
    at += d;
    return span;
  });
}

/** Rejects an output that lost a segment's worth of media while exiting 0. */
export function assertDurationMatches(outputSec: number, inputSec: number): void {
  const tolerance = Math.max(DURATION_TOLERANCE_SEC, inputSec * DURATION_TOLERANCE_RATIO);
  if (!(outputSec > 0) || Math.abs(outputSec - inputSec) > tolerance) {
    throw new Error(
      `Stitched take is ${outputSec.toFixed(2)}s but its segments total ${inputSec.toFixed(2)}s — refusing to keep it`,
    );
  }
}

/** Runs `fn` over `items` with at most `limit` running at once, keeping order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** An audio-only take was sent a stream with a picture and no sound (a silent screen share): nothing of it is kept. */
export class NoSoundToKeepError extends Error {
  constructor() { super('This stream has no sound, and the take is audio only'); }
}

/**
 * Joins `segmentPaths` (already in take order, already local) into one file in
 * a fresh temp dir. `startsMs` (each segment's start from the take's start)
 * lets lost stretches be filled so the track keeps the take's length.
 * `dropVideo` keeps only the sound (audio-only takes). The
 * caller owns cleanup of the returned path's directory; on failure the temp
 * dir is removed here.
 */
export async function stitchTakeSegments(segmentPaths: string[], startsMs?: number[], opts: { dropVideo?: boolean } = {}): Promise<StitchedTake> {
  if (segmentPaths.length === 0) throw new Error('A take needs at least one segment');

  const probed = await mapLimit(segmentPaths, PROBE_CONCURRENCY, probeSegment);
  // Audio-only take: the picture is left behind here, so it never reaches storage.
  const soundOnly = Boolean(opts.dropVideo) && probed.some((p) => p.video);
  const probes = soundOnly ? probed.map((p) => ({ ...p, video: undefined })) : probed;
  if (soundOnly && !probes.some((p) => p.audio)) throw new NoSoundToKeepError();
  const gaps = gapsBetween(probes, startsMs);
  const gapSec = gaps.reduce((sum, g) => sum + g, 0);
  const inputSec = probes.reduce((sum, p) => sum + p.durationSec, 0) + gapSec;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `take-${uuidv4()}-`));
  const mode: StitchedTake['mode'] = gapSec === 0 && canStreamCopy(probes) ? 'copy' : 'reencode';

  try {
    const { outputPath, mimeType } = mode === 'copy'
      ? await stitchByCopy(probes, workDir, soundOnly)
      : await stitchByReencode(probes, gaps, workDir);

    const durationSec = await measureDurationSec(outputPath);
    assertDurationMatches(durationSec, inputSec);
    const size = fs.statSync(outputPath).size;

    logger.info('Take stitched', { segments: probes.length, mode, inputSec, gapSec, durationSec, size });
    const hasAudio = probes.some((p) => !!p.audio);
    const picture = soundOnly ? undefined : probes.find((p) => p.video)?.video;
    const fps = picture ? outputFps(probes.map((p) => (p.video ? p.fps : undefined))) : undefined;
    const covered = coveredSpans(probes.map((p) => p.durationSec), mode === 'copy' ? [] : gaps);
    return { outputPath, durationSec, size, mimeType, mode, segmentCount: probes.length, hasAudio, covered, ...(picture ? { width: picture.width, height: picture.height, fps } : {}) };
  } catch (error) {
    fs.rmSync(workDir, { recursive: true, force: true });
    throw error;
  }
}

/** Removes a stitched output and its temp dir. Never throws. */
export function removeStitchOutput(outputPath: string): void {
  try {
    fs.rmSync(path.dirname(outputPath), { recursive: true, force: true });
  } catch (err) {
    logger.warn('Could not remove stitch temp dir', { outputPath, error: (err as Error).message });
  }
}
