import type { ProcessorOptions, Track, TrackProcessor } from 'livekit-client';
import { logger } from '@/lib/logger';
import { GradeRenderer } from './gradeShader';
import { FRAME_BUDGET_MS, POWER_WINDOW_FRAMES, nextPowerLevel, type PowerLevel } from './cameraEffects';
import { NO_GRADE, type CameraGrade } from './cameraLook';
import type { FaceTracker } from './faceTracker';
import { cropOf, detectEveryMs, FULL_FRAME, initialFraming, letGo, mainFace, observe, stepFraming, type FramingState } from './liveFraming';

type VideoProcessor = TrackProcessor<Track.Kind.Video>;

/**
 * The camera's last stage before publish (vfx-filters-luts-beauty): grades whatever comes out of the
 * background effect (blur, an image, green screen, or the plain camera) and is the processor LiveKit sees.
 * OBS's filter chain is the model: colour filters sit after keying on the same source, and changing the
 * key never rebuilds the colour stage. Here the background effect is an inner processor that can be
 * swapped (`setInner`) while this stage's output track stays the same, so the published camera and the
 * local recorder keep one track: changing blur, look or touch up mid-take never starts a new segment.
 *
 * Draws on a canvas (captureStream), like ChromaKeyProcessor, on a timer while the tab is hidden so the
 * picture never freezes for the others. It times its own frames: when they keep missing the budget it
 * reports low power once (CameraEffectController then drops touch up and the segmenter steps down).
 *
 * Auto-framing (vfx-auto-framing) is a crop in the same draw: a face detector (faceTracker.ts, on the CPU a
 * few times a second) feeds liveFraming.ts, whose spring moves the crop every frame. Off, the crop eases
 * back to the whole picture and the detector is closed.
 */
export class GradedProcessor implements VideoProcessor {
  name = 'cue-grade';
  processedTrack?: MediaStreamTrack;
  /** The camera itself (owned by the LocalVideoTrack, never stopped here). */
  source?: MediaStreamTrack;
  inner: VideoProcessor | null = null;

  private opts: ProcessorOptions<Track.Kind.Video> | null = null;
  private readonly canvas = document.createElement('canvas');
  private readonly video = document.createElement('video');
  private innerElement: HTMLVideoElement | null = null;
  private renderer: GradeRenderer | null = null;
  private grade: CameraGrade = NO_GRADE;
  private power: PowerLevel = 'full';
  private frameMs: number[] = [];
  private raf = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastDraw = 0;
  private running = false;
  private framing: FramingState = initialFraming();
  private tracker: FaceTracker | null = null;
  private lastDetect = 0;
  private lastStep = 0;

  constructor(private readonly onLowPower?: () => void) {
    this.video.muted = true;
    this.video.playsInline = true;
  }

  async init(opts: ProcessorOptions<Track.Kind.Video>): Promise<void> {
    this.opts = opts;
    this.source = opts.track;
    const settings = opts.track.getSettings();
    this.canvas.width = settings.width ?? 1280;
    this.canvas.height = settings.height ?? 720;
    this.renderer = new GradeRenderer(this.canvas);
    this.renderer.setLut(this.grade.lut);
    if (this.inner) await this.inner.init(this.innerOpts(opts));
    await this.feed();
    this.running = true;
    this.loop();
    this.processedTrack = this.canvas.captureStream(30).getVideoTracks()[0];
  }

  /** The camera changed underneath (device switch, unmute): the inner restarts, the output track stays. */
  async restart(opts: ProcessorOptions<Track.Kind.Video>): Promise<void> {
    this.opts = opts;
    this.source = opts.track;
    if (this.inner) await this.inner.restart(this.innerOpts(opts));
    await this.feed();
  }

  async destroy(): Promise<void> {
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const inner = this.inner;
    this.inner = null;
    await inner?.destroy().catch((err: unknown) => logger.warn('[CameraGrade] inner cleanup failed', { err: String(err) }));
    this.processedTrack?.stop();
    this.processedTrack = undefined;
    this.video.pause();
    this.video.srcObject = null;
    this.releaseInnerElement();
    this.renderer?.dispose();
    this.renderer = null;
    this.tracker?.close();
    this.tracker = null;
    this.source = undefined;
  }

  /** Swap the background effect under the grade. The old one goes first (they may share a canvas on Safari's path); the output holds its last frame meanwhile. */
  async setInner(next: VideoProcessor | null): Promise<void> {
    const old = this.inner;
    this.inner = null;
    if (old) await old.destroy().catch((err: unknown) => logger.warn('[CameraGrade] inner cleanup failed', { err: String(err) }));
    this.releaseInnerElement();
    if (next && this.opts) await next.init(this.innerOpts(this.opts));
    this.inner = next;
    await this.feed();
  }

  setGrade(grade: CameraGrade): void {
    this.grade = grade;
    this.renderer?.setLut(grade.lut);
    if (grade.frame && !this.tracker) void this.startTracker();
  }

  private async startTracker(): Promise<void> {
    const { FaceTracker: Tracker } = await import('./faceTracker');
    if (!this.grade.frame || this.tracker) return;
    this.tracker = new Tracker();
    await this.tracker.load();
  }

  /** The crop for this frame: detection a few times a second while framing, the spring every frame. */
  private frameCrop(now: number): { x: number; y: number; w: number; h: number } {
    const dt = this.lastStep ? (now - this.lastStep) / 1000 : 0;
    this.lastStep = now;
    const t = now / 1000;
    if (this.grade.frame && this.tracker && now - this.lastDetect >= detectEveryMs(this.power === 'low')) {
      this.lastDetect = now;
      const faces = this.tracker.detect(this.video);
      if (faces) observe(this.framing, mainFace(faces), t);
    } else if (!this.grade.frame) {
      letGo(this.framing);
      if (this.tracker) { this.tracker.close(); this.tracker = null; }
    }
    stepFraming(this.framing, dt);
    const crop = cropOf(this.framing);
    return crop.w > 0.999 ? FULL_FRAME : crop;
  }

  setPower(level: PowerLevel): void {
    this.power = level;
  }

  /** The inner effect reads the camera through its own hidden element, never LiveKit's (two users of one element fight over it). */
  private innerOpts(opts: ProcessorOptions<Track.Kind.Video>): ProcessorOptions<Track.Kind.Video> {
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.srcObject = new MediaStream([opts.track]);
    void el.play().catch(() => undefined);
    this.innerElement = el;
    return { ...opts, element: el };
  }

  private releaseInnerElement(): void {
    if (!this.innerElement) return;
    this.innerElement.pause();
    this.innerElement.srcObject = null;
    this.innerElement = null;
  }

  private async feed(): Promise<void> {
    const input = this.inner?.processedTrack ?? this.source;
    if (!input) return;
    const current = (this.video.srcObject as MediaStream | null)?.getVideoTracks()[0];
    if (current === input) return;
    this.video.srcObject = new MediaStream([input]);
    await this.video.play().catch(() => undefined);
  }

  private loop = (): void => {
    if (!this.running) return;
    const now = performance.now();
    const minGap = this.power === 'low' ? 1000 / 24 : 1000 / 31;
    if (now - this.lastDraw >= minGap && this.renderer) {
      this.lastDraw = now;
      const smooth = this.power === 'low' ? 0 : this.grade.smooth;
      if (this.renderer.draw(this.video, smooth, this.frameCrop(now))) this.sample(performance.now() - now);
    }
    if (typeof document !== 'undefined' && document.hidden) this.timer = setTimeout(this.loop, 33);
    else this.raf = requestAnimationFrame(this.loop);
  };

  private sample(ms: number): void {
    if (this.power === 'low') return;
    this.frameMs.push(ms);
    if (this.frameMs.length < POWER_WINDOW_FRAMES) return;
    const next = nextPowerLevel(this.power, this.frameMs);
    this.frameMs = [];
    if (next !== 'low') return;
    this.power = 'low';
    logger.info('[CameraGrade] frames over budget, touch up paused', { budgetMs: FRAME_BUDGET_MS });
    this.onLowPower?.();
  }
}
