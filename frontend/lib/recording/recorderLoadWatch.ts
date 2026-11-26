import { logger } from '@/lib/logger';
import {
  asFrameRate, constraintsFor, isVideoQuality, recordedSetting, recorderBehind, stepDown, stepDownLine,
  type LoadSample, type Setting,
} from './qualityBudget';
import type { RecordingQualitySettings } from '@/types/recording';

/**
 * Watches the recorded camera during a take and steps the camera down one
 * notch when the computer cannot keep up (dropped frames or MediaRecorder
 * handing chunks over late, three readings in a row; rules in
 * qualityBudget.ts). Only a recorder that falls behind is stepped down: a
 * slow upload never lowers quality (the chunks wait in the browser and the
 * person is told it will finish after they stop). Riverside does the same
 * for local recordings on weak machines.
 *
 * The step is a constraint change on the live camera track: the take keeps
 * going in the same segment, the call's own send layers are capped anyway.
 */

const SAMPLE_MS = 2000;

/** Chrome 117+: per-track frame counters (MediaStreamTrack.stats). */
interface TrackFrameStats { totalFrames?: number; discardedFrames?: number }

function frameStats(track: MediaStreamTrack): TrackFrameStats | null {
  const stats = (track as MediaStreamTrack & { stats?: TrackFrameStats }).stats;
  return stats && typeof stats.totalFrames === 'number' ? stats : null;
}

export interface LoadWatch {
  /** MediaRecorder handed over a chunk. */
  chunk(at?: number): void;
  /** Paused or between segments: the next chunk's wait is not lateness. */
  reset(): void;
  stop(): void;
}

export function watchRecorderLoad(
  stream: MediaStream, quality: RecordingQualitySettings, onStepDown: (line: string) => void,
): LoadWatch {
  const track = stream.getVideoTracks()[0];
  if (!track || typeof window === 'undefined') return { chunk: () => undefined, reset: () => undefined, stop: () => undefined };
  const chosen: Setting = { quality: isVideoQuality(quality.videoQuality) ? quality.videoQuality : '1080p', fps: asFrameRate(quality.frameRate) };
  let current = recordedSetting(chosen, typeof track.getSettings === 'function' ? track.getSettings() : null);
  let samples: LoadSample[] = [];
  let lastChunk: number | null = null;
  let gap: number | null = null;
  let stepping = false;

  const sample = () => {
    if (track.readyState !== 'live' || stepping) return;
    const s = frameStats(track);
    samples = [...samples.slice(-6), { at: Date.now(), frames: s?.totalFrames, dropped: s?.discardedFrames, chunkGapMs: gap }];
    gap = null;
    if (!recorderBehind(samples)) return;
    const next = stepDown(current);
    samples = [];
    if (!next || typeof track.applyConstraints !== 'function') return;
    stepping = true;
    const c = constraintsFor(next);
    track.applyConstraints({ width: { ideal: c.width }, height: { ideal: c.height }, frameRate: { ideal: c.frameRate } })
      .then(() => {
        logger.warn('[RecorderLoad] recorder fell behind; stepped the camera down', { from: current, to: next });
        onStepDown(stepDownLine(current, next));
        current = next;
      })
      .catch((err: unknown) => logger.warn('[RecorderLoad] could not step the camera down', { err: String(err) }))
      .finally(() => { stepping = false; });
  };
  const id = window.setInterval(sample, SAMPLE_MS);
  return {
    chunk(at = Date.now()) {
      if (lastChunk !== null) gap = Math.max(gap ?? 0, at - lastChunk);
      lastChunk = at;
    },
    reset() { lastChunk = null; gap = null; samples = []; },
    stop() { window.clearInterval(id); },
  };
}
