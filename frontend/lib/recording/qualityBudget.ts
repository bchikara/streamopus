/**
 * What a recording setting costs, and what this computer, camera and plan
 * allow. Pure (no browser, no React), so the numbers have their own check
 * (lib/recording/__checks__/quality-budget.check.mjs).
 *
 * Bitrates: the 30 fps column is what Cue has recorded since launch (VP9 in
 * Chrome); 60 fps takes 1.5 times that, the ratio YouTube's upload guide uses
 * between its 30 and 60 fps rows. VP8 and H.264 (Safari records MP4) need
 * about 1.4 times VP9's bits for the same picture. Riverside and Descript
 * show the same kind of "about N GB per hour" line next to the choice.
 */

export type VideoQuality = '480p' | '720p' | '1080p' | '4k';
export type FrameRate = 30 | 60;
export type VideoCodec = 'vp9' | 'vp8' | 'h264';

export interface Setting { quality: VideoQuality; fps: FrameRate }

const ORDER: readonly VideoQuality[] = ['480p', '720p', '1080p', '4k'];
const BASE_BPS: Record<VideoQuality, number> = { '480p': 500_000, '720p': 2_500_000, '1080p': 5_000_000, '4k': 20_000_000 };
const FPS60_FACTOR = 1.5;
const CODEC_FACTOR: Record<VideoCodec, number> = { vp9: 1, vp8: 1.4, h264: 1.4 };
const AUDIO_BPS: Record<string, number> = {
  voice: 64_000,
  high: 192_000,
  maximum: 320_000,
  // Opus tops out at 510 kbps; asking for more was silently capped.
  lossless: 510_000,
  // Lossless WAV is a separate 'wav' stream (PcmRecorder); the camera's own sound stays at the Opus maximum.
  wav: 510_000,
};
/** Opus bits a second for an audio choice (MediaRecorder's audioBitsPerSecond). */
export const audioBitrate = (q: string): number => AUDIO_BPS[q] ?? AUDIO_BPS.high;
/** A 48 kHz 16-bit stereo WAV next to it ('wav' choice), bits a second. */
export const WAV_BPS = 48_000 * 16 * 2;

/** A camera that reports at least this many frames a second can record at 60. */
export const MIN_FPS_FOR_60 = 50;

export const isVideoQuality = (v: unknown): v is VideoQuality => typeof v === 'string' && (ORDER as readonly string[]).includes(v);
export const asFrameRate = (v: unknown): FrameRate => (v === 60 ? 60 : 30);
export const qualityName = (q: VideoQuality): string => (q === '4k' ? '4K' : q);
export const settingName = (s: Setting): string => `${qualityName(s.quality)} at ${s.fps} fps`;

/**
 * The order LocalRecorder tries: VP9 where the browser has it (Chrome, Edge,
 * Firefox), then VP8, then whatever WebM gives, then MP4 (Safari, H.264).
 * Kept as before: the stitcher and the editor's preview rules expect WebM
 * VP8/VP9 or MP4 H.264, and Chrome uses its hardware encoder for VP9 where
 * the machine has one.
 */
export const VIDEO_MIME_CANDIDATES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] as const;

export function pickVideoMime(isSupported: (mime: string) => boolean): string {
  return VIDEO_MIME_CANDIDATES.find((t) => isSupported(t)) ?? 'video/webm';
}

export function codecOfMime(mime: string): VideoCodec {
  const m = mime.toLowerCase();
  if (m.includes('vp9')) return 'vp9';
  if (m.includes('mp4') || m.includes('avc') || m.includes('h264')) return 'h264';
  return 'vp8';
}

/** Bits per second of picture for MediaRecorder's videoBitsPerSecond. */
export function videoBitrate(s: Setting, codec: VideoCodec = 'vp9'): number {
  const bps = BASE_BPS[s.quality] * (s.fps === 60 ? FPS60_FACTOR : 1) * CODEC_FACTOR[codec];
  return Math.round(bps / 100_000) * 100_000;
}

/** The size the camera really delivers, as a quality (its short edge decides, so a sideways camera reads right). */
export function qualityOfSize(width: number | undefined, height: number | undefined): VideoQuality | null {
  if (!width || !height) return null;
  const short = Math.min(width, height);
  if (short >= 2000) return '4k';
  if (short >= 1000) return '1080p';
  if (short >= 700) return '720p';
  return '480p';
}

/**
 * What the recorder is really recording: the camera's actual size and rate
 * when it reports them (a 1080p choice on a 720p webcam is a 720p file and
 * needs 720p's bits), the choice otherwise.
 */
export function recordedSetting(chosen: Setting, actual?: { width?: number; height?: number; frameRate?: number } | null): Setting {
  const quality = qualityOfSize(actual?.width, actual?.height) ?? chosen.quality;
  const fps: FrameRate = actual?.frameRate ? (actual.frameRate >= MIN_FPS_FOR_60 ? 60 : 30) : chosen.fps;
  return { quality: ORDER.indexOf(quality) < ORDER.indexOf(chosen.quality) ? quality : chosen.quality, fps };
}

export function bytesPerMinute(s: Setting, audioBps: number, codec: VideoCodec = 'vp9'): number {
  return ((videoBitrate(s, codec) + audioBps) / 8) * 60;
}

/** "450 MB", "2.3 GB": two figures are plenty for an estimate. */
export function formatSize(bytes: number): string {
  if (bytes >= 1e9) return `${(Math.round(bytes / 1e8) / 10).toString()} GB`;
  if (bytes >= 100e6) return `${Math.round(bytes / 1e7) * 10} MB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** "about 450 MB per 10 minutes" */
export function sizeLine(bytesPerMin: number, minutes = 10): string {
  return `about ${formatSize(bytesPerMin * minutes)} per ${minutes} minutes`;
}

export function mbps(bitsPerSecond: number): string {
  const m = bitsPerSecond / 1e6;
  return `${m >= 10 ? Math.round(m) : Math.round(m * 10) / 10} Mbps`;
}

// ─── Camera and plan gating ──────────────────────────────────────────────────

/** 60 fps only when the open camera says it can (getCapabilities frameRate.max >= 50); unknown means no. */
export function fps60Fits(limits: { maxFps: number | null } | null | undefined): boolean {
  return Boolean(limits?.maxFps && limits.maxFps >= MIN_FPS_FOR_60);
}

/** What a plan allows (backend config/plans.ts), and whether limits are enforced (USAGE_ENFORCE). */
export interface PlanCaps { name: string; maxQuality: VideoQuality; maxFps: FrameRate; enforced: boolean }
export interface PlanRow { name: string; price: number; maxQuality?: unknown; maxFps?: unknown }

/** Plans that carry no caps (an older server) allow everything. */
export function capsOf(plan: PlanRow | null | undefined, enforced: boolean): PlanCaps | null {
  if (!plan || !isVideoQuality(plan.maxQuality)) return null;
  return { name: plan.name, maxQuality: plan.maxQuality, maxFps: asFrameRate(plan.maxFps), enforced };
}

/** The cheapest plan that includes `need`, for "On Pro and up". */
function cheapestWith(plans: readonly PlanRow[], fits: (p: PlanRow) => boolean): string | null {
  const ok = plans.filter(fits).sort((a, b) => a.price - b.price);
  return ok[0]?.name ?? null;
}

/** Why this quality is not open on the plan, or null. Nothing is refused while limits are not enforced. */
export function planBlocksQuality(q: VideoQuality, caps: PlanCaps | null, plans: readonly PlanRow[] = []): string | null {
  if (!caps?.enforced || ORDER.indexOf(q) <= ORDER.indexOf(caps.maxQuality)) return null;
  const on = cheapestWith(plans, (p) => isVideoQuality(p.maxQuality) && ORDER.indexOf(p.maxQuality) >= ORDER.indexOf(q));
  return on ? `On the ${on} plan and up` : `Not on the ${caps.name} plan`;
}

export function planBlocksFps(fps: FrameRate, caps: PlanCaps | null, plans: readonly PlanRow[] = []): string | null {
  if (!caps?.enforced || fps <= caps.maxFps) return null;
  const on = cheapestWith(plans, (p) => asFrameRate(p.maxFps) >= fps);
  return on ? `On the ${on} plan and up` : `Not on the ${caps.name} plan`;
}

/**
 * The setting actually used: a saved choice the camera or plan no longer
 * allows (another webcam, a lapsed plan) falls back instead of failing.
 */
export function allowedSetting(chosen: Setting, cam: { top: VideoQuality; maxFps: number | null } | null, caps: PlanCaps | null): Setting {
  let quality = chosen.quality;
  if (cam && ORDER.indexOf(quality) > ORDER.indexOf(cam.top)) quality = cam.top;
  if (caps?.enforced && ORDER.indexOf(quality) > ORDER.indexOf(caps.maxQuality)) quality = caps.maxQuality;
  let fps = chosen.fps;
  if (fps === 60 && cam && !fps60Fits(cam)) fps = 30;
  if (fps === 60 && caps?.enforced && caps.maxFps < 60) fps = 30;
  return { quality, fps };
}

// ─── Before the take: will this computer and connection keep up? ─────────────

/** Below this many minutes of room, say how long the browser can hold the take if the connection drops. */
export const ROOM_WARN_MINUTES = 30;

export interface BudgetInput {
  setting: Setting;
  audioBps: number;
  codec?: VideoCodec;
  /** Free browser storage (quota minus usage), when the browser says. */
  freeBytes?: number | null;
  /** The last measured upload speed when the upload had a backlog (bytes a second). */
  uploadBytesPerSec?: number | null;
}

export interface Budget { perTen: string; warnings: string[] }

export function budgetFor(i: BudgetInput): Budget {
  const perMin = bytesPerMinute(i.setting, i.audioBps, i.codec);
  const warnings: string[] = [];
  if (i.freeBytes != null && i.freeBytes > 0) {
    const minutes = Math.floor(i.freeBytes / perMin);
    if (minutes < ROOM_WARN_MINUTES) {
      warnings.push(`This browser can hold about ${Math.max(1, minutes)} minutes at this setting. That only matters if your connection drops; free up space or pick a lower setting for long takes.`);
    }
  }
  const recordBps = (perMin / 60) * 8;
  const upBps = (i.uploadBytesPerSec ?? 0) * 8;
  if (upBps > 0 && upBps < recordBps) {
    warnings.push(`Your last upload ran at about ${mbps(upBps)} and this setting records about ${mbps(recordBps)}, so your recording will finish uploading a while after you stop. Keep the tab open until it says Safe to close.`);
  }
  return { perTen: sizeLine(perMin), warnings };
}

// ─── During the take: is the recorder falling behind? ───────────────────────

/**
 * One reading of the recorded camera, taken every few seconds. `frames` and
 * `dropped` are running totals from the track (Chrome's track.stats:
 * totalFrames, discardedFrames); `chunkGapMs` is the time between the last
 * two chunks MediaRecorder handed over (asked for every 2 s: an encoder that
 * cannot keep up hands them over late).
 */
export interface LoadSample { at: number; frames?: number; dropped?: number; chunkGapMs?: number | null }

export const CHUNK_EXPECTED_MS = 2000;
/** Readings in a row that must look bad before stepping down: a single hiccup (a tab switch, a GC) is not enough. */
export const BEHIND_READINGS = 3;
const DROP_RATIO = 0.2;
const LATE_CHUNK_MS = CHUNK_EXPECTED_MS * 1.75;

function readingIsBad(prev: LoadSample, cur: LoadSample): boolean {
  const frames = (cur.frames ?? 0) - (prev.frames ?? 0);
  const dropped = (cur.dropped ?? 0) - (prev.dropped ?? 0);
  const dropping = frames > 0 && dropped / frames > DROP_RATIO;
  const late = (cur.chunkGapMs ?? 0) > LATE_CHUNK_MS;
  return dropping || late;
}

/** True when the last BEHIND_READINGS readings all show dropped frames or late chunks. */
export function recorderBehind(samples: readonly LoadSample[]): boolean {
  if (samples.length < BEHIND_READINGS + 1) return false;
  const tail = samples.slice(-(BEHIND_READINGS + 1));
  for (let i = 1; i < tail.length; i++) if (!readingIsBad(tail[i - 1], tail[i])) return false;
  return true;
}

/** One step lighter: 60 fps goes to 30 first (half the work, same picture size), then the size steps down, never below 720p. */
export function stepDown(s: Setting): Setting | null {
  if (s.fps === 60) return { quality: s.quality, fps: 30 };
  const i = ORDER.indexOf(s.quality);
  if (i <= ORDER.indexOf('720p')) return null;
  return { quality: ORDER[i - 1], fps: 30 };
}

export function stepDownLine(from: Setting, to: Setting): string {
  return `Your computer could not keep up with ${settingName(from)}, so the rest of this take records at ${settingName(to)}. Nothing recorded so far is lost.`;
}

/** The pixel size and rate to ask the camera for at a setting. */
export function constraintsFor(s: Setting): { width: number; height: number; frameRate: number } {
  const size: Record<VideoQuality, [number, number]> = { '480p': [854, 480], '720p': [1280, 720], '1080p': [1920, 1080], '4k': [3840, 2160] };
  const [width, height] = size[s.quality];
  return { width, height, frameRate: s.fps };
}

// ─── During the take: is the upload keeping up? ──────────────────────────────

export interface BacklogSample { at: number; bytes: number }
const BACKLOG_WINDOW_MS = 60_000;
const BACKLOG_MIN_SPAN_MS = 30_000;
const BACKLOG_MIN_BYTES = 20e6;
/** An upload with less waiting than this is keeping up; the speed it shows is capped by the recording, not the line. */
export const SATURATED_BACKLOG_BYTES = 8e6;

export function pushBacklog(list: readonly BacklogSample[], s: BacklogSample): BacklogSample[] {
  return [...list.filter((x) => s.at - x.at <= BACKLOG_WINDOW_MS), s];
}

/**
 * The waiting pile has grown for the last half minute or more and is big:
 * the connection is slower than the recording. Recording carries on (the
 * chunks wait in the browser); the person is told it will finish uploading
 * after they stop.
 */
export function uploadFallingBehind(list: readonly BacklogSample[]): boolean {
  if (list.length < 3) return false;
  const first = list[0];
  const last = list[list.length - 1];
  if (last.at - first.at < BACKLOG_MIN_SPAN_MS || last.bytes < BACKLOG_MIN_BYTES) return false;
  for (let i = 1; i < list.length; i++) if (list[i].bytes < list[i - 1].bytes) return false;
  return last.bytes - first.bytes > 5e6;
}
