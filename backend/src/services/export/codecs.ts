import { execFile } from 'child_process';
import { promisify } from 'util';
import { logger } from '../../utils/logger';
import { ffArgs } from '../../utils/ffmpegInput';

/**
 * The video codecs and quality levels an export can be made with, and what each means for ffmpeg: the encoder
 * of every chunk, the container the chunks and the finished file are in, the sound codec that goes with it and
 * the subtitle format the container takes. Pure except availableCodecs (asks the local ffmpeg once).
 * Checked by __checks__/export-codecs.check.ts (rules) and export-codecs-render.check.ts (real files).
 *
 * Why these (research 2026-11-25): H.264 MP4 plays everywhere and stays the default; HEVC is what iPhones record
 * and roughly halves the file at the same look, tagged hvc1 so QuickTime, Safari and iOS open it (hev1 does not
 * play there); ProRes 422 in MOV is what Premiere, Resolve and Final Cut take without a long re-encode (Descript
 * and Riverside offer it for the same reason); WebM VP9 with Opus is the open web format. Chunks of one export are
 * encoded alike and joined without encoding again, which every one of these allows inside its own container.
 * DNxHR (rec-pro-codecs, 2026-12-11) is Avid's intermediate, in MOV with PCM like ProRes: what Media Composer
 * and Windows edit suites take natively, and what Resolve's free version reads without ProRes decoding quirks.
 * ProRes and DNxHR are the "pro" codecs: on Pro and Business (config/plans.ts proCodecs).
 */

export const CODECS = ['h264', 'hevc', 'prores', 'vp9', 'dnxhr'] as const;
export type Codec = (typeof CODECS)[number];
export const QUALITIES = ['standard', 'high', 'small'] as const;
export type Quality = (typeof QUALITIES)[number];
export type Container = 'mp4' | 'mov' | 'webm';

export const DEFAULT_CODEC: Codec = 'h264';
export const DEFAULT_QUALITY: Quality = 'standard';

/** One chunk's video encoder. `codec`/`quality` absent: H.264 at `crf` (what every export was before they could be chosen). */
export interface Encoder { crf: number; preset: string; codec?: Codec; quality?: Quality }

/** x264/x265 CRF and libvpx-vp9 CRF per quality; ProRes has no CRF, its profile is the quality (1 LT, 2 422, 3 HQ). */
const H264_CRF: Record<Quality, number> = { standard: 20, high: 17, small: 26 };
const HEVC_CRF: Record<Quality, number> = { standard: 23, high: 20, small: 28 };
const VP9_CRF: Record<Quality, number> = { standard: 32, high: 24, small: 38 };
const PRORES_PROFILE: Record<Quality, number> = { standard: 2, high: 3, small: 1 };
/** DNxHR profiles: HQ (8-bit 4:2:2), HQX (10-bit 4:2:2) for grading, SQ for a lighter file. */
const DNXHR_PROFILE: Record<Quality, string> = { standard: 'dnxhr_hq', high: 'dnxhr_hqx', small: 'dnxhr_sq' };
/** The editing codecs: very large, intra-frame, PCM sound, MOV. Pro and Business only (config/plans.ts proCodecs). */
export const PRO_CODECS: readonly Codec[] = ['prores', 'dnxhr'];
export const isProCodec = (c: Codec | undefined): boolean => !!c && PRO_CODECS.includes(c);
const OPUS_BITRATE = '160k';

const FILE: Record<Codec, { container: Container; mime: string }> = {
  h264: { container: 'mp4', mime: 'video/mp4' },
  hevc: { container: 'mp4', mime: 'video/mp4' },
  prores: { container: 'mov', mime: 'video/quicktime' },
  vp9: { container: 'webm', mime: 'video/webm' },
  dnxhr: { container: 'mov', mime: 'video/quicktime' },
};

export const containerOf = (codec: Codec = DEFAULT_CODEC): Container => FILE[codec].container;
export const mimeOf = (codec: Codec = DEFAULT_CODEC): string => FILE[codec].mime;
/** The ffmpeg muxer name for a container. */
export const muxerOf = (c: Container): string => c;
/** ffprobe's codec_name for each codec, for checking a finished file. */
export const PROBE_NAME: Record<Codec, string> = { h264: 'h264', hevc: 'hevc', prores: 'prores', vp9: 'vp9', dnxhr: 'dnxhd' };
/** ffprobe's profile for each DNxHR quality (DNxHR is reported as codec dnxhd with one of these). */
export const DNXHR_PROBE_PROFILE: Record<Quality, string> = { standard: 'DNXHR HQ', high: 'DNXHR HQX', small: 'DNXHR SQ' };
/**
 * The pixel format a codec is encoded in: 10-bit 4:2:2 for ProRes 422 and DNxHR HQX, 8-bit 4:2:2 for DNxHR HQ
 * and SQ, 8-bit 4:2:0 for the delivery codecs.
 */
export function pixFmtOf(codec: Codec = DEFAULT_CODEC, quality: Quality = DEFAULT_QUALITY): string {
  if (codec === 'prores') return 'yuv422p10le';
  if (codec === 'dnxhr') return quality === 'high' ? 'yuv422p10le' : 'yuv422p';
  return 'yuv420p';
}

/** The encoder for a codec and quality. */
export function encoderFor(codec: Codec = DEFAULT_CODEC, quality: Quality = DEFAULT_QUALITY): Encoder {
  if (codec === 'h264') return { crf: H264_CRF[quality], preset: 'veryfast', ...(quality !== 'standard' ? { quality } : {}) };
  const crf = codec === 'hevc' ? HEVC_CRF[quality] : codec === 'vp9' ? VP9_CRF[quality] : 0;
  return { crf, preset: 'veryfast', codec, quality };
}

/** The `-c:v ...` arguments of a chunk. A keyframe every two seconds keeps the join and seeking in players quick. */
export function videoCodecArgs(e: Encoder, fps: number): string[] {
  const codec = e.codec ?? DEFAULT_CODEC;
  const gop = ['-g', String(fps * 2)];
  if (codec === 'hevc') return ['-c:v', 'libx265', '-preset', e.preset, '-crf', String(e.crf), '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', ...gop];
  if (codec === 'prores') return ['-c:v', 'prores_ks', '-profile:v', String(PRORES_PROFILE[e.quality ?? DEFAULT_QUALITY]), '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le'];
  if (codec === 'dnxhr') return ['-c:v', 'dnxhd', '-profile:v', DNXHR_PROFILE[e.quality ?? DEFAULT_QUALITY], '-pix_fmt', pixFmtOf('dnxhr', e.quality)];
  if (codec === 'vp9') return ['-c:v', 'libvpx-vp9', '-crf', String(e.crf), '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-pix_fmt', 'yuv420p', ...gop];
  return ['-c:v', 'libx264', '-preset', e.preset, '-crf', String(e.crf), '-pix_fmt', 'yuv420p', ...gop];
}

/** The container arguments of a chunk or a finished file (MP4 and MOV keep the old time base, so H.264 chunks are as before). */
export function containerArgs(c: Container, final = false): string[] {
  if (c === 'webm') return ['-f', 'webm'];
  return [...(final ? ['-movflags', '+faststart'] : ['-video_track_timescale', '15360']), '-f', c];
}

/**
 * The sound of the finished file from the AAC mix: copied into MP4, made PCM for ProRes and DNxHR (what editing apps
 * expect next to ProRes, and no AAC priming to trim), Opus for WebM (WebM takes Opus or Vorbis, never AAC).
 */
export function audioCodecArgs(codec: Codec = DEFAULT_CODEC): string[] {
  if (isProCodec(codec)) return ['-c:a', 'pcm_s16le'];
  if (codec === 'vp9') return ['-c:a', 'libopus', '-b:a', OPUS_BITRATE];
  return ['-c:a', 'copy'];
}

/** A captions track in the file: MP4's and MOV's own timed text, WebVTT in WebM. */
export const subtitleCodecOf = (codec: Codec = DEFAULT_CODEC): string => (codec === 'vp9' ? 'webvtt' : 'mov_text');

/** The encoder each codec needs in the local ffmpeg (VP9 also needs Opus for its sound). */
const NEEDS: Record<Codec, string[]> = { h264: ['libx264'], hevc: ['libx265'], prores: ['prores_ks'], vp9: ['libvpx-vp9', 'libopus'], dnxhr: ['dnxhd'] };

/** The codecs a list of ffmpeg's encoders (`ffmpeg -encoders` output) can make. */
export function codecsIn(encoders: string): Codec[] {
  const names = new Set(encoders.split('\n').map((l) => l.trim().split(/\s+/)[1]).filter(Boolean));
  return CODECS.filter((c) => NEEDS[c].every((n) => names.has(n)));
}

const execFileAsync = promisify(execFile);
let asked: Promise<Codec[]> | null = null;

/** The codecs this server's ffmpeg can make, asked once. H.264 alone when ffmpeg cannot be asked. */
export function availableCodecs(): Promise<Codec[]> {
  asked = asked ?? execFileAsync('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-encoders']), { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 })
    .then(({ stdout }) => codecsIn(stdout))
    .catch((error: unknown) => {
      logger.warn('Could not list ffmpeg encoders; offering H.264 only', { error: (error as Error).message });
      asked = null;
      return [DEFAULT_CODEC];
    });
  return asked;
}
