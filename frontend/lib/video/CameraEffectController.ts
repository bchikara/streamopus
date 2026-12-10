import type { LocalVideoTrack, TrackProcessor, Track } from 'livekit-client';
import type { BackgroundProcessorWrapper, SwitchBackgroundProcessorOptions } from '@livekit/track-processors';
import { logger } from '@/lib/logger';
import type { ChromaKeyProcessor } from './ChromaKeyProcessor';
import {
  NO_EFFECT, POWER_WINDOW_FRAMES, browserEffectSupport, clampToSupport, effectFamily, nextPowerLevel, sameEffect,
  type BackgroundEffect, type PowerLevel,
} from './cameraEffects';
import { TASKS_VISION_WASM, segmenterModelFor } from './modelAssets';

export interface CameraEffectControllerOptions {
  /**
   * Live room: turning the effect off keeps the segmentation processor as a
   * pass-through, so turning it back on mid-take does not swap the camera track
   * (the recorder keeps one segment). Previews release it instead to save power.
   */
  keepTrackStable: boolean;
  /** The track's output may have changed (processor set, swapped or removed). */
  onOutputChanged?: () => void;
  /** The effect could not start; the camera carries on without it. One calm line. */
  onFallback?: (message: string) => void;
}

const FALLBACK_LINE = 'Your background effect could not start, so your camera is showing as normal.';

/**
 * One camera effect pipeline for every place a camera is shown: the green room
 * and Settings previews, and the published camera in the studio
 * (LiveKitManager). Like Google Meet and Zoom, the effect is applied to the
 * camera track before anyone sees it, and changes swap the effect on the same
 * track rather than reopening the camera. Blur and image backgrounds share one
 * LiveKit BackgroundProcessor (switchTo keeps its output track); green screen is
 * lib/video/ChromaKeyProcessor. Every change runs through one queue, so rapid
 * clicks apply in order and a teardown never races a build.
 */
export class CameraEffectController {
  private readonly options: CameraEffectControllerOptions;
  private effect: BackgroundEffect = NO_EFFECT;
  private track: LocalVideoTrack | null = null;
  private ai: BackgroundProcessorWrapper | null = null;
  private chroma: ChromaKeyProcessor | null = null;
  private queue: Promise<void> = Promise.resolve();
  private power: PowerLevel = 'full';
  private frameMs: number[] = [];

  constructor(options: CameraEffectControllerOptions) {
    this.options = options;
  }

  get current(): BackgroundEffect {
    return this.effect;
  }

  get powerLevel(): PowerLevel {
    return this.power;
  }

  /** Remember the effect and apply it to the attached track (if any). */
  setEffect(effect: BackgroundEffect): Promise<void> {
    if (sameEffect(effect, this.effect)) return this.queue;
    this.effect = effect;
    return this.enqueue(() => this.apply());
  }

  /** Apply the current effect to a camera track, before it is published or shown. */
  attach(track: LocalVideoTrack): Promise<void> {
    return this.enqueue(async () => {
      if (this.track && this.track !== track) await this.dropProcessors();
      this.track = track;
      await this.apply();
    });
  }

  isAttachedTo(track: LocalVideoTrack | undefined | null): boolean {
    return !!track && track === this.track;
  }

  /** Stop and free every processor (track stop, leaving the page). The effect choice is kept. */
  release(): Promise<void> {
    return this.enqueue(async () => {
      await this.dropProcessors();
      this.track = null;
    });
  }

  /** The camera before any effect: for "Record my original camera" and for noticing an unplugged camera. */
  originalTrack(): MediaStreamTrack | null {
    const track = this.track;
    if (!track) return null;
    const processor = track.getProcessor();
    if (processor && processor === this.ai && this.ai.source) return this.ai.source;
    if (processor && processor === this.chroma && this.chroma.source) return this.chroma.source;
    return processor ? null : track.mediaStreamTrack;
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    const run = this.queue.then(job);
    this.queue = run.catch((err) => logger.error('[CameraEffects] queued change failed', err as Error));
    return this.queue;
  }

  private async apply(): Promise<void> {
    const track = this.track;
    if (!track) return;
    const wanted = clampToSupport(this.effect, browserEffectSupport());
    if (wanted !== this.effect) logger.info('[CameraEffects] effect not supported in this browser, camera stays plain', { type: this.effect.type });
    try {
      const family = effectFamily(wanted);
      if (family === 'none') await this.applyNone(track);
      else if (family === 'chroma') await this.applyChroma(track, wanted);
      else await this.applyAi(track, aiOptions(wanted));
    } catch (err) {
      logger.error('[CameraEffects] effect failed, camera stays plain', err as Error);
      await this.dropProcessors();
      this.options.onFallback?.(FALLBACK_LINE);
    }
    this.options.onOutputChanged?.();
  }

  private async applyNone(track: LocalVideoTrack): Promise<void> {
    if (this.chroma) {
      await track.stopProcessor();
      this.chroma = null;
    }
    if (!this.ai) return;
    if (this.options.keepTrackStable && track.getProcessor() === this.ai) {
      await this.ai.switchTo({ mode: 'disabled' });
      return;
    }
    await track.stopProcessor();
    this.ai = null;
  }

  private async applyAi(track: LocalVideoTrack, opts: SwitchBackgroundProcessorOptions): Promise<void> {
    if (this.ai && track.getProcessor() === this.ai) {
      await this.ai.switchTo(opts);
      return;
    }
    const processor = await this.makeAi(opts);
    // setProcessor starts the new one first, then stops (and destroys) whatever was on the track.
    await track.setProcessor(processor);
    this.ai = processor;
    this.chroma = null;
  }

  private async applyChroma(track: LocalVideoTrack, effect: BackgroundEffect): Promise<void> {
    const chroma = effect.type === 'chroma' ? effect.chroma : undefined;
    const cfg = { ...chroma, backgroundUrl: chroma?.backgroundUrl ?? null };
    if (this.chroma && track.getProcessor() === this.chroma) {
      await this.chroma.update(cfg);
      return;
    }
    const { ChromaKeyProcessor: Chroma } = await import('./ChromaKeyProcessor');
    const processor = new Chroma(cfg);
    await track.setProcessor(processor as TrackProcessor<Track.Kind.Video>);
    this.chroma = processor;
    this.ai = null;
  }

  private async makeAi(opts: SwitchBackgroundProcessorOptions): Promise<BackgroundProcessorWrapper> {
    const { BackgroundProcessor } = await import('@livekit/track-processors');
    const canvasPath = browserEffectSupport().ai === 'canvas';
    return BackgroundProcessor({
      ...opts,
      // The canvas path (Safari, Firefox) draws on the main thread: a lower rate keeps the page responsive.
      maxFps: canvasPath || this.power === 'low' ? 24 : 30,
      segmenterOptions: { delegate: 'GPU' },
      // Both from Cue's own origin: without tasksVisionFileSet LiveKit would fetch the WASM from cdn.jsdelivr.net.
      assetPaths: { tasksVisionFileSet: TASKS_VISION_WASM, modelAssetPath: segmenterModelFor(this.power) },
      onFrameProcessed: (stats) => this.sampleFrame(stats.processingTimeMs),
    });
  }

  private sampleFrame(ms: number): void {
    this.frameMs.push(ms);
    if (this.frameMs.length < POWER_WINDOW_FRAMES) return;
    const next = nextPowerLevel(this.power, this.frameMs);
    this.frameMs = [];
    if (next === this.power) return;
    this.power = next;
    logger.info('[CameraEffects] frames are dropping, moving to low-power segmentation');
    void this.enqueue(() => this.rebuildAi());
  }

  /** The segmentation model only changes on a new processor: build one at the new power level. */
  private async rebuildAi(): Promise<void> {
    const track = this.track;
    const wanted = clampToSupport(this.effect, browserEffectSupport());
    if (!track || !this.ai || track.getProcessor() !== this.ai || effectFamily(wanted) !== 'ai') return;
    try {
      const processor = await this.makeAi(aiOptions(wanted));
      await track.setProcessor(processor);
      this.ai = processor;
    } catch (err) {
      logger.warn('[CameraEffects] low-power rebuild failed, keeping the current one', { err: String(err) });
    }
    this.options.onOutputChanged?.();
  }

  private async dropProcessors(): Promise<void> {
    const track = this.track;
    const attached = track?.getProcessor();
    const ours = !!attached && (attached === this.ai || attached === this.chroma);
    try {
      if (track && ours) await track.stopProcessor();
      else {
        // Already detached (the track was stopped, which destroys its processor): destroy is safe to repeat.
        await this.ai?.destroy();
        await this.chroma?.destroy();
      }
    } catch (err) {
      logger.warn('[CameraEffects] processor cleanup failed', { err: String(err) });
    }
    this.ai = null;
    this.chroma = null;
    this.frameMs = [];
  }
}

function aiOptions(effect: BackgroundEffect): SwitchBackgroundProcessorOptions {
  if (effect.type === 'virtual') return { mode: 'virtual-background', imagePath: effect.imageUrl };
  return { mode: 'background-blur', blurRadius: effect.type === 'blur' ? effect.radius : undefined };
}
