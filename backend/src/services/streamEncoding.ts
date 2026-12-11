import { planFor } from './usage';
import { canvasEncodingFor, resolvePreset, settingsLine, PRESETS, type Canvas, type PlanLimits, type PresetWarning, type ResolvedSettings, type SharedEncoding } from '../utils/streamPresets';
import { logger } from '../utils/logger';

/**
 * Stream presets on the server (tracker stream-platform-presets): the
 * host's plan limits, the shared encoding each canvas egress starts with,
 * and the setup editor's preview (POST /api/setups/presets/preview).
 */

export async function planLimitsFor(userId: string): Promise<PlanLimits> {
  const plan = await planFor(userId);
  return { maxLines: plan.maxQuality === '4k' ? 2160 : 1080, maxFps: plan.maxFps, planName: plan.name };
}

export interface Member { platform: string; preset?: unknown; format?: unknown; rtmpUrl?: string }

/** The encoding one canvas's egress starts with, from its destinations' presets. */
export function encodingForGroup(canvas: Canvas, members: Member[], quality: unknown, plan?: PlanLimits): SharedEncoding | undefined {
  if (!members.length) return undefined;
  const resolved = members.map((m) => ({ platform: m.platform, settings: resolvePreset({ platform: m.platform, preset: m.preset, format: canvas, quality, plan }).settings }));
  const { encoding } = canvasEncodingFor(canvas, resolved);
  logger.info('Stream encoding picked', { canvas, width: encoding.width, height: encoding.height, kbps: encoding.videoBitrate, keyframe: encoding.keyFrameInterval });
  return encoding;
}

export interface PreviewDestination { settings: ResolvedSettings; line: string; warnings: PresetWarning[] }
export interface PresetPreview {
  presets: typeof PRESETS;
  plan: PlanLimits;
  destinations: PreviewDestination[];
  canvases: Array<{ canvas: Canvas; line: string; destinations: number[] }>;
}

const MAX_PREVIEW = 20;

/** Settings and warnings for each destination of a setup being edited, and the stream each canvas sends. */
export async function previewPresets(userId: string, body: unknown): Promise<PresetPreview> {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const raw = Array.isArray(b.destinations) ? b.destinations.slice(0, MAX_PREVIEW) : [];
  const plan = await planLimitsFor(userId);
  const members: Member[] = raw.map((x) => {
    const r = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    return { platform: typeof r.platform === 'string' ? r.platform.slice(0, 20) : 'custom', preset: r.preset, format: r.format, rtmpUrl: typeof r.rtmpUrl === 'string' ? r.rtmpUrl.slice(0, 300) : undefined };
  });
  const destinations: PreviewDestination[] = members.map((m) => {
    const r = resolvePreset({ platform: m.platform, preset: m.preset, format: m.format, quality: b.quality, rtmpUrl: m.rtmpUrl, plan });
    return { settings: r.settings, line: settingsLine(r.settings), warnings: r.warnings };
  });
  const byCanvas = new Map<Canvas, number[]>();
  destinations.forEach((d, i) => byCanvas.set(d.settings.canvas, [...(byCanvas.get(d.settings.canvas) ?? []), i]));
  const canvases: PresetPreview['canvases'] = [];
  for (const [canvas, idx] of byCanvas) {
    const shared = canvasEncodingFor(canvas, idx.map((i) => ({ platform: members[i].platform, settings: destinations[i].settings })));
    for (const w of shared.warnings) destinations[idx[w.index]].warnings.push(w.warning);
    const e = shared.encoding;
    canvases.push({ canvas, destinations: idx, line: settingsLine({ preset: 'auto', canvas, width: e.width, height: e.height, fps: e.framerate, videoKbps: e.videoBitrate, keyframeSec: e.keyFrameInterval, audioKbps: e.audioBitrate, audioHz: e.audioFrequency }) });
  }
  return { presets: PRESETS, plan, destinations, canvases };
}
