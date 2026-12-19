import { spawn } from 'child_process';
import { ffArgs } from '../../utils/ffmpegInput';
import { colourOf, type ColourFields, type VideoColour } from './colourTags';

/**
 * What an uploaded file really is, read from its content with ffprobe (never
 * from its name or the type the browser sent). Works on a local path or a
 * signed storage URL (ffprobe reads only what it needs, with range requests).
 */

export interface MediaProbe {
  kind: 'video' | 'audio';
  /** ffprobe's format_name, e.g. 'mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm', 'avi', 'mp3', 'wav'. */
  container: string;
  /** The QuickTime/MP4 major brand ('qt  ', 'isom', 'M4A '), when there is one. */
  brand?: string;
  /** MIME type for serving the original, from the container. */
  mimeType: string;
  /** Seconds; 0 when the file does not say (browser recordings without an index). */
  duration: number;
  bitrate: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec?: string;
  pixFmt?: string;
  /** As shown, after `rotation`. */
  width?: number;
  height?: number;
  fps?: number;
  /** Degrees clockwise the stored picture is turned for display: 0, 90, 180 or 270. */
  rotation: number;
  audioCodec?: string;
  sampleRate?: number;
  channels?: number;
  /** When the file says it was made (container or stream creation_time), ISO 8601. */
  createdAt?: string;
  /** The picture's colour tags, when it states any (colourTags.ts). */
  colour?: VideoColour;
}

interface RawStream extends ColourFields {
  codec_type?: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string;
  avg_frame_rate?: string; r_frame_rate?: string; sample_rate?: string; channels?: number; duration?: string;
  disposition?: { attached_pic?: number }; tags?: { rotate?: string; creation_time?: string };
  side_data_list?: Array<{ rotation?: number | string }>;
}
type RawTags = { major_brand?: string; creation_time?: string; 'com.apple.quicktime.creationdate'?: string };
export interface RawProbe { streams?: RawStream[]; format?: { format_name?: string; duration?: string; bit_rate?: string; tags?: RawTags } }

/**
 * When the file was made, from its own metadata: the phone's capture date
 * (QuickTime creationdate, with its time zone) first, then the container's or a
 * stream's creation_time. Years before 1990 are dropped (MP4's zero date is 1904,
 * cameras with no clock write 1970). Undefined when the file does not say.
 */
export function createdAtOf(raw: RawProbe): string | undefined {
  const candidates = [raw.format?.tags?.['com.apple.quicktime.creationdate'], raw.format?.tags?.creation_time, ...(raw.streams ?? []).map((s) => s.tags?.creation_time)];
  for (const c of candidates) {
    if (typeof c !== 'string' || !c.trim()) continue;
    const t = Date.parse(c.trim());
    if (Number.isFinite(t) && new Date(t).getUTCFullYear() >= 1990 && t <= Date.now() + 86_400_000) return new Date(t).toISOString();
  }
  return undefined;
}

/** Containers that are pictures or text, not recordings, even when ffprobe finds a "video" stream in them. */
const NOT_RECORDINGS = /(^|,)(hls|applehttp|dash|concat|ffconcat|sdp|rtsp|data|image2|tty|[a-z0-9]+_pipe|gif|apng|webp|svg|srt|ass|webvtt|lrc|txt)(,|$)/;
const STILL_CODECS = new Set(['png', 'bmp', 'gif', 'webp', 'tiff', 'ansi', 'svg', 'jpegls', 'jpeg2000']);

/**
 * The only readers ffprobe may use on a file we did not make (security review 2026-11-25).
 * Playlist and list readers (hls, dash, concat, image2 sequences) open further
 * URLs or files named inside the file itself, which would let an upload make the
 * server fetch internal addresses. Audio and video containers only.
 */
export const SAFE_DEMUXERS = [
  'mov', 'matroska', 'avi', 'mp3', 'wav', 'w64', 'ogg', 'flac', 'aac', 'mpegts', 'mpeg', 'mpegvideo',
  'flv', 'live_flv', 'asf', 'aiff', 'caf', 'amr', 'ac3', 'eac3', 'dts', 'truehd', 'mxf', 'h264', 'hevc',
  'm4v', 'ivf', 'wv', 'ape', 'mpc', 'mpc8', 'tta', 'dv', 'nut', 'rm', 'gxf', 'au', 'mlp', 'loas', 'latm',
].join(',');
const SAFE_INPUT = ['-format_whitelist', SAFE_DEMUXERS];

export function run(cmd: string, args: string[], timeoutMs: number, errCap = 20_000): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d: Buffer) => { if (out.length < 8_000_000) out += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { if (err.length < errCap) err += d.toString(); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

function rate(r?: string): number | undefined {
  const [a, b] = (r ?? '').split('/').map(Number);
  const v = b ? a / b : a;
  return Number.isFinite(v) && v > 0 && v < 1000 ? Math.round(v * 1000) / 1000 : undefined;
}

/** Display rotation, clockwise. ffprobe's display matrix says -90 for a phone held upright; old files say rotate=90. */
function rotationOf(s: RawStream): number {
  const matrix = s.side_data_list?.find((d) => d.rotation !== undefined)?.rotation;
  const deg = matrix !== undefined ? -num(matrix) : num(s.tags?.rotate);
  const r = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  return r;
}

const MIME: Array<[RegExp, string, string]> = [
  [/^mp3$/, 'audio/mpeg', 'audio/mpeg'],
  [/^wav$/, 'audio/wav', 'audio/wav'],
  [/^flac$/, 'audio/flac', 'audio/flac'],
  [/^aac$/, 'audio/aac', 'audio/aac'],
  [/^ogg$/, 'audio/ogg', 'video/ogg'],
  [/^avi$/, 'video/x-msvideo', 'video/x-msvideo'],
  [/webm/, 'audio/webm', 'video/webm'],
  [/matroska/, 'audio/x-matroska', 'video/x-matroska'],
];

function mimeOf(container: string, brand: string | undefined, kind: 'video' | 'audio', videoCodec?: string, audioCodec?: string): string {
  if (container.includes('mp4') || container.includes('mov')) {
    if (kind === 'audio') return 'audio/mp4';
    return brand?.trim() === 'qt' ? 'video/quicktime' : 'video/mp4';
  }
  // ffprobe calls every Matroska file 'matroska,webm'; only VP8/VP9/AV1 with Opus/Vorbis is WebM.
  if (container.includes('matroska')) {
    const webm = (!videoCodec || /^(vp8|vp9|av1)$/.test(videoCodec)) && (!audioCodec || /^(opus|vorbis)$/.test(audioCodec));
    if (webm) return kind === 'audio' ? 'audio/webm' : 'video/webm';
  }
  const hit = MIME.find(([re]) => re.test(container) && !(re.source === 'webm' && container.includes('matroska')));
  if (hit) return kind === 'audio' ? hit[1] : hit[2];
  return kind === 'audio' ? 'audio/octet-stream' : 'video/octet-stream';
}

/** The probe, or null when the file is not a recording ffmpeg can read (text, pictures, anything else). */
export function parseProbe(raw: RawProbe): MediaProbe | null {
  const container = raw.format?.format_name ?? '';
  if (!container || NOT_RECORDINGS.test(container)) return null;
  const streams = raw.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic && !STILL_CODECS.has(s.codec_name ?? '') && num(s.width) > 0);
  const audio = streams.find((s) => s.codec_type === 'audio' && s.codec_name && s.codec_name !== 'none');
  if (!video && !audio) return null;
  const kind = video ? 'video' : 'audio';
  const brand = raw.format?.tags?.major_brand;
  const duration = num(raw.format?.duration) || Math.max(num(video?.duration), num(audio?.duration));
  const rotation = video ? rotationOf(video) : 0;
  const turned = rotation === 90 || rotation === 270;
  const probe: MediaProbe = {
    kind, container, ...(brand ? { brand } : {}),
    mimeType: mimeOf(container, brand, kind, video?.codec_name, audio?.codec_name),
    duration: Math.round(duration * 1000) / 1000,
    bitrate: num(raw.format?.bit_rate),
    hasVideo: Boolean(video), hasAudio: Boolean(audio), rotation,
  };
  const createdAt = createdAtOf(raw);
  if (createdAt) probe.createdAt = createdAt;
  if (video) {
    Object.assign(probe, {
      videoCodec: video.codec_name, pixFmt: video.pix_fmt,
      width: turned ? video.height : video.width, height: turned ? video.width : video.height,
      fps: rate(video.avg_frame_rate) ?? rate(video.r_frame_rate),
    });
    const colour = colourOf(video);
    if (colour) probe.colour = colour;
  }
  if (audio) Object.assign(probe, { audioCodec: audio.codec_name, sampleRate: num(audio.sample_rate) || undefined, channels: audio.channels });
  return probe;
}

export type ProbeResult = { ok: true; probe: MediaProbe } | { ok: false; reason: 'not-media' | 'unreadable' };

/**
 * Reads the file. 'not-media': ffprobe read it and it is not audio or video.
 * 'unreadable': ffprobe could not get at it (network, timeout), so nothing is known.
 */
export async function probeMedia(input: string, timeoutMs = 30_000): Promise<ProbeResult> {
  const r = await run('ffprobe', ffArgs('ffprobe', [...SAFE_INPUT, '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', input]), timeoutMs);
  if (r.code === 0) {
    try {
      const probe = parseProbe(JSON.parse(r.out) as RawProbe);
      return probe ? { ok: true, probe } : { ok: false, reason: 'not-media' };
    } catch {
      return { ok: false, reason: 'not-media' };
    }
  }
  // Storage or network trouble says nothing about the file; anything else ffprobe rejects is not a recording.
  const unreachable = r.code === null || r.code === -1 || /Server returned|Connection (refused|reset|timed out)|timed out|Input\/output error|Failed to resolve|network/i.test(r.err);
  return { ok: false, reason: unreachable ? 'unreadable' : 'not-media' };
}

/**
 * The real length when the container does not say (a browser recording
 * without an index): the end of the last packet, read without decoding.
 */
export async function measuredDuration(file: string, kind: 'video' | 'audio'): Promise<number> {
  const r = await run('ffprobe', ffArgs('ffprobe', [...SAFE_INPUT, '-v', 'error', '-select_streams', kind === 'video' ? 'v:0' : 'a:0', '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', file]), 10 * 60_000);
  let end = 0;
  for (const line of r.out.split('\n')) {
    const [pts, dur] = line.split(',').map(Number);
    if (Number.isFinite(pts)) end = Math.max(end, pts + (Number.isFinite(dur) ? dur : 0));
  }
  return Math.round(end * 1000) / 1000;
}

/** The longest gap between keyframes in the first minute, seconds. Packets only, no decoding. */
export async function keyframeGap(file: string, duration: number): Promise<number> {
  const window = Math.min(60, duration || 60);
  const r = await run('ffprobe', ffArgs('ffprobe', [...SAFE_INPUT, '-v', 'error', '-select_streams', 'v:0', '-read_intervals', `%+${window}`, '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', file]), 2 * 60_000);
  const keys = r.out.split('\n').filter((l) => /,K/.test(l)).map((l) => Number(l.split(',')[0])).filter(Number.isFinite).sort((a, b) => a - b);
  if (keys.length === 0) return window;
  let gap = 0;
  for (let i = 1; i < keys.length; i++) gap = Math.max(gap, keys[i] - keys[i - 1]);
  // What is left after the last keyframe is at least part of the next gap.
  gap = Math.max(gap, window - keys[keys.length - 1]);
  return Math.round(gap * 100) / 100;
}

/**
 * MP4/MOV: is the index (moov) before the media (mdat)? Without it the browser
 * must fetch the end of the file before it can play. Read from ffprobe's trace
 * of the top-level boxes, so it works on a storage URL without downloading.
 */
export async function indexFirst(input: string): Promise<boolean | undefined> {
  const r = await run('ffprobe', ffArgs('ffprobe', [...SAFE_INPUT, '-v', 'trace', '-show_entries', 'format=format_name', '-of', 'csv=p=0', input]), 60_000, 400_000);
  const moov = r.err.search(/type:'moov' parent:'root'/);
  const mdat = r.err.search(/type:'mdat' parent:'root'/);
  if (moov < 0 && mdat < 0) return undefined;
  if (moov < 0) return false;
  return mdat < 0 || moov < mdat;
}
