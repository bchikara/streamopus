/**
 * Stream presets per destination (tracker stream-platform-presets). Each
 * platform has documented encoder settings; a destination picks a preset
 * ("Recommended" by default) and gets resolution, bitrate, keyframe interval
 * and audio inside that platform's limits. Pure, so the checks and the setup
 * editor's preview run it without a server.
 *
 * Pattern (design-inspiration): Restream and StreamYard pick the encoder
 * settings for each destination themselves and only show the numbers; OBS
 * shows the same numbers in one line. Cue does both: one preset choice, the
 * resulting numbers, and a calm line when the plan, Cue's encoder or the
 * platform cannot do what was asked.
 *
 * One encoder runs per canvas (16:9, 9:16, 1:1), so destinations that share a
 * canvas share one encoding: the lowest bitrate, resolution and audio any of
 * them takes, and the shortest keyframe interval (canvasEncodingFor).
 *
 * Platform facts from each platform's encoder help pages as of 2026; the ones
 * marked OWNER-CONFIRM were not verified against a live account.
 */

export type PresetId = 'auto' | '1080p' | '720p' | '1080p60' | 'vertical' | 'square';
export const PRESET_IDS: readonly PresetId[] = ['auto', '1080p', '720p', '1080p60', 'vertical', 'square'];
export const isPresetId = (v: unknown): v is PresetId => (PRESET_IDS as readonly unknown[]).includes(v);

export type Canvas = 'landscape' | 'portrait' | 'square';
export type Quality = '720p' | '1080p';

export interface PlatformSpec {
  name: string;
  /** Most lines (short side) and frame rate the platform takes. */
  maxLines: number;
  maxFps: number;
  /** Highest video bitrate it takes, kbps. */
  maxKbps: number;
  /** What it recommends at 1080 and 720 lines, 30 fps, kbps. */
  kbps1080: number;
  kbps720: number;
  /** Keyframe interval it asks for, seconds. */
  keyframeSec: number;
  audioKbps: number;
  audioHz: 44100 | 48000;
  /** Only takes rtmps:// (encrypted) addresses. */
  needsRtmps?: boolean;
  /** 'only': vertical only (TikTok, Instagram); 'no': shows vertical letterboxed; 'yes': takes both. */
  vertical: 'yes' | 'no' | 'only';
}

const generic = (name: string, maxKbps: number): PlatformSpec => ({
  name, maxLines: 1080, maxFps: 60, maxKbps, kbps1080: Math.min(6000, maxKbps), kbps720: 4000, keyframeSec: 2, audioKbps: 128, audioHz: 48000, vertical: 'no',
});

export const PLATFORM_SPECS: Record<string, PlatformSpec> = {
  // YouTube Live encoder settings: 1080p30 up to 10 Mbps, 720p30 up to 6 Mbps; keyframe 2 s (4 s at most); AAC 128 kbps 48 kHz. Vertical live is supported.
  youtube: { name: 'YouTube', maxLines: 2160, maxFps: 60, maxKbps: 51_000, kbps1080: 6000, kbps720: 4000, keyframeSec: 2, audioKbps: 128, audioHz: 48000, vertical: 'yes' },
  // Twitch broadcasting guidelines: 6,000 kbps ceiling, keyframe 2 s, AAC up to 160 kbps.
  twitch: { name: 'Twitch', maxLines: 1080, maxFps: 60, maxKbps: 6000, kbps1080: 6000, kbps720: 4500, keyframeSec: 2, audioKbps: 160, audioHz: 48000, vertical: 'no' },
  // OWNER-CONFIRM: Facebook Live guide: up to 1080p and 9 Mbps, keyframe 2 s, AAC 128 kbps 48 kHz, rtmps only.
  facebook: { name: 'Facebook', maxLines: 1080, maxFps: 60, maxKbps: 9000, kbps1080: 6000, kbps720: 4000, keyframeSec: 2, audioKbps: 128, audioHz: 48000, needsRtmps: true, vertical: 'yes' },
  // LinkedIn Live: up to 1080p30, 6 Mbps, keyframe 2 s, AAC 128 kbps 48 kHz.
  linkedin: { name: 'LinkedIn', maxLines: 1080, maxFps: 30, maxKbps: 6000, kbps1080: 6000, kbps720: 4000, keyframeSec: 2, audioKbps: 128, audioHz: 48000, vertical: 'no' },
  // OWNER-CONFIRM: Kick recommends 1080p60 up to 8 Mbps, keyframe 2 s, AAC 160 kbps.
  kick: { name: 'Kick', maxLines: 1080, maxFps: 60, maxKbps: 8000, kbps1080: 6000, kbps720: 4500, keyframeSec: 2, audioKbps: 160, audioHz: 48000, vertical: 'no' },
  // OWNER-CONFIRM: X Media Studio Producer: up to 1080p, 9 Mbps, keyframe 3 s, AAC 128 kbps.
  x: { name: 'X', maxLines: 1080, maxFps: 60, maxKbps: 9000, kbps1080: 6000, kbps720: 4000, keyframeSec: 3, audioKbps: 128, audioHz: 48000, vertical: 'yes' },
  // OWNER-CONFIRM: TikTok LIVE Studio's top preset is 1080x1920 at 6 Mbps; vertical only.
  tiktok: { name: 'TikTok', maxLines: 1080, maxFps: 60, maxKbps: 6000, kbps1080: 4500, kbps720: 3000, keyframeSec: 2, audioKbps: 128, audioHz: 48000, vertical: 'only' },
  // OWNER-CONFIRM: Instagram Live Producer, like Facebook's vertical live (1080x1920, 6 Mbps), rtmps only.
  instagram: { name: 'Instagram', maxLines: 1080, maxFps: 30, maxKbps: 6000, kbps1080: 4500, kbps720: 3000, keyframeSec: 2, audioKbps: 128, audioHz: 48000, needsRtmps: true, vertical: 'only' },
  rumble: generic('Rumble', 8000),
  trovo: generic('Trovo', 6000),
  dlive: generic('DLive', 6000),
  custom: { ...generic('Custom RTMP', 51_000), vertical: 'yes' },
};

export const specOf = (platform: string): PlatformSpec => PLATFORM_SPECS[platform] ?? PLATFORM_SPECS.custom;

/** What Cue's stream encoder (LiveKit egress, utils/egressEncoding.ts) can send today. */
export const EGRESS_LIMITS = { maxLines: 1080, maxFps: 30 } as const;

/** What the person's plan allows (config/plans.ts maxQuality / maxFps). */
export interface PlanLimits { maxLines: number; maxFps: number; planName: string }

export interface Preset { id: PresetId; label: string; hint: string }

export const PRESETS: readonly Preset[] = [
  { id: 'auto', label: 'Recommended', hint: "The platform's own recommended settings at this setup's quality." },
  { id: '1080p', label: '1080p 16:9', hint: 'Full HD landscape, 30 fps.' },
  { id: '720p', label: '720p 16:9', hint: 'Lighter landscape stream for weaker connections.' },
  { id: '1080p60', label: '1080p 60 fps', hint: 'Smooth motion for games and sport.' },
  { id: 'vertical', label: 'Vertical 9:16', hint: '1080x1920 for TikTok, Shorts and Reels-style live.' },
  { id: 'square', label: 'Square 1:1', hint: '1080x1080 for feed-style live.' },
];

export type WarningKind = 'plan' | 'encoder' | 'platform' | 'shared';
export interface PresetWarning { kind: WarningKind; message: string }

export interface ResolvedSettings {
  preset: PresetId;
  canvas: Canvas;
  width: number;
  height: number;
  fps: number;
  videoKbps: number;
  keyframeSec: number;
  audioKbps: number;
  audioHz: number;
}

export interface ResolveInput { platform: string; preset?: unknown; format?: unknown; quality?: unknown; rtmpUrl?: string; plan?: PlanLimits }

const isCanvas = (v: unknown): v is Canvas => v === 'landscape' || v === 'portrait' || v === 'square';
const kbpsText = (n: number): string => `${n.toLocaleString('en-US')} kbps`;

/** The canvas and size a preset asks for, before any limit. */
function asked(preset: PresetId, spec: PlatformSpec, format: unknown, quality: unknown): { canvas: Canvas; lines: number; fps: number } {
  if (preset === 'vertical') return { canvas: 'portrait', lines: 1080, fps: 30 };
  if (preset === 'square') return { canvas: 'square', lines: 1080, fps: 30 };
  if (preset === '1080p') return { canvas: 'landscape', lines: 1080, fps: 30 };
  if (preset === '720p') return { canvas: 'landscape', lines: 720, fps: 30 };
  if (preset === '1080p60') return { canvas: 'landscape', lines: 1080, fps: 60 };
  const canvas: Canvas = isCanvas(format) ? format : spec.vertical === 'only' ? 'portrait' : 'landscape';
  return { canvas, lines: canvas === 'landscape' && quality === '720p' ? 720 : 1080, fps: 30 };
}

function sizeOf(canvas: Canvas, lines: number): { width: number; height: number } {
  if (canvas === 'portrait') return { width: lines, height: Math.round((lines * 16) / 9) };
  if (canvas === 'square') return { width: lines, height: lines };
  return { width: Math.round((lines * 16) / 9), height: lines };
}

/** Lines and fps after the platform, the plan and Cue's encoder; each cut is said once. */
function limitMotion(want: { lines: number; fps: number }, spec: PlatformSpec, plan: PlanLimits | undefined, warnings: PresetWarning[]): { lines: number; fps: number } {
  let { lines, fps } = want;
  if (lines > spec.maxLines) { warnings.push({ kind: 'platform', message: `${spec.name} takes up to ${spec.maxLines}p, so this streams at ${spec.maxLines}p.` }); lines = spec.maxLines; }
  if (fps > spec.maxFps) { warnings.push({ kind: 'platform', message: `${spec.name} takes up to ${spec.maxFps} fps.` }); fps = spec.maxFps; }
  if (plan && fps > plan.maxFps) { warnings.push({ kind: 'plan', message: `Your ${plan.planName} plan streams at up to ${plan.maxFps} fps; 60 fps comes with Pro.` }); fps = plan.maxFps; }
  if (plan && lines > plan.maxLines) { warnings.push({ kind: 'plan', message: `Your ${plan.planName} plan streams at up to ${plan.maxLines}p.` }); lines = plan.maxLines; }
  if (fps > EGRESS_LIMITS.maxFps) { warnings.push({ kind: 'encoder', message: `Cue's live encoder sends ${EGRESS_LIMITS.maxFps} fps for now, so this goes out at ${lines}p${EGRESS_LIMITS.maxFps}.` }); fps = EGRESS_LIMITS.maxFps; }
  if (lines > EGRESS_LIMITS.maxLines) { warnings.push({ kind: 'encoder', message: `Cue's live encoder sends up to ${EGRESS_LIMITS.maxLines}p.` }); lines = EGRESS_LIMITS.maxLines; }
  return { lines, fps };
}

function platformNotes(spec: PlatformSpec, canvas: Canvas, rtmpUrl: string | undefined, warnings: PresetWarning[]): void {
  if (spec.vertical === 'only' && canvas !== 'portrait') warnings.push({ kind: 'platform', message: `${spec.name} live is vertical. Pick Vertical 9:16, or viewers see a small picture with bars.` });
  if (spec.vertical === 'no' && canvas !== 'landscape') warnings.push({ kind: 'platform', message: `${spec.name} shows a ${canvas === 'portrait' ? 'vertical' : 'square'} stream inside a 16:9 player, with bars at the sides.` });
  if (spec.needsRtmps && rtmpUrl && /^rtmp:\/\//i.test(rtmpUrl)) warnings.push({ kind: 'platform', message: `${spec.name} only takes rtmps:// addresses. Paste the rtmps:// one it gives you.` });
}

/** One destination's settings: the preset inside the platform's, the plan's and the encoder's limits, with what was cut. */
export function resolvePreset(i: ResolveInput): { settings: ResolvedSettings; warnings: PresetWarning[] } {
  const spec = specOf(i.platform);
  const preset: PresetId = isPresetId(i.preset) ? i.preset : 'auto';
  const warnings: PresetWarning[] = [];
  const want = asked(preset, spec, i.format, i.quality);
  const { lines, fps } = limitMotion(want, spec, i.plan, warnings);
  const base = lines >= 1080 ? spec.kbps1080 : spec.kbps720;
  // 60 fps needs about half again the bitrate; never above what the platform takes.
  const videoKbps = Math.min(spec.maxKbps, fps > 30 ? Math.round(base * 1.5) : base);
  platformNotes(spec, want.canvas, i.rtmpUrl, warnings);
  const { width, height } = sizeOf(want.canvas, lines);
  return {
    settings: { preset, canvas: want.canvas, width, height, fps, videoKbps, keyframeSec: spec.keyframeSec, audioKbps: spec.audioKbps, audioHz: spec.audioHz },
    warnings,
  };
}

/** "1920x1080 · 30 fps · 6,000 kbps · keyframe 2 s · AAC 128 kbps 48 kHz" */
export function settingsLine(s: ResolvedSettings): string {
  return `${s.width}x${s.height} · ${s.fps} fps · ${kbpsText(s.videoKbps)} · keyframe ${s.keyframeSec} s · AAC ${s.audioKbps} kbps ${s.audioHz / 1000} kHz`;
}

export interface SharedEncoding { canvas: Canvas; width: number; height: number; framerate: number; videoBitrate: number; audioBitrate: number; audioFrequency: number; keyFrameInterval: number }

/**
 * One encoder per canvas: the settings every destination on it can take
 * (lowest bitrate, lines, fps and audio; shortest keyframe interval), and a
 * line for each destination that gets less than it asked for.
 */
export function canvasEncodingFor(canvas: Canvas, members: Array<{ platform: string; settings: ResolvedSettings }>): { encoding: SharedEncoding; warnings: Array<{ index: number; warning: PresetWarning }> } {
  const pick = (f: (s: ResolvedSettings) => number) => Math.min(...members.map((m) => f(m.settings)));
  const lines = pick((s) => Math.min(s.width, s.height));
  const { width, height } = sizeOf(canvas, lines);
  const encoding: SharedEncoding = {
    canvas, width, height, framerate: pick((s) => s.fps), videoBitrate: pick((s) => s.videoKbps),
    audioBitrate: pick((s) => s.audioKbps), audioFrequency: pick((s) => s.audioHz), keyFrameInterval: pick((s) => s.keyframeSec),
  };
  const warnings: Array<{ index: number; warning: PresetWarning }> = [];
  const limiter = (f: (s: ResolvedSettings) => number) => members.find((m) => f(m.settings) === pick(f));
  members.forEach((m, index) => {
    const lower: string[] = [];
    if (Math.min(m.settings.width, m.settings.height) > lines) lower.push(`${lines}p`);
    if (m.settings.videoKbps > encoding.videoBitrate) lower.push(kbpsText(encoding.videoBitrate));
    if (m.settings.fps > encoding.framerate) lower.push(`${encoding.framerate} fps`);
    if (!lower.length) return;
    const by = limiter((s) => s.videoKbps)?.platform ?? m.platform;
    warnings.push({ index, warning: { kind: 'shared', message: `Shares one ${canvas === 'landscape' ? '16:9' : canvas === 'portrait' ? '9:16' : '1:1'} stream with ${specOf(by).name}, so it gets ${lower.join(', ')}.` } });
  });
  return { encoding, warnings };
}

/** Whether vertical live works end to end: Cue's encoder draws a 9:16 canvas (portrait egress), so yes. */
export const VERTICAL_SUPPORTED = true;
