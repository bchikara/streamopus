import type { FaceDetector } from '@mediapipe/tasks-vision';
import { logger } from '@/lib/logger';
import { FACE_DETECTOR, TASKS_VISION_WASM } from './modelAssets';
import { facesFrom, type FaceBox } from './liveFraming';

/**
 * The face detector behind live auto-framing: MediaPipe's BlazeFace short-range model (Apache-2.0, 230 KB),
 * served from Cue's own origin like the segmenter (public/mediapipe, pinned in MANIFEST.json), run on the CPU
 * a few times a second (liveFraming detectEveryMs), so it leaves the GPU to the picture and costs a few
 * milliseconds a second. Nothing leaves the browser.
 */
export class FaceTracker {
  private detector: FaceDetector | null = null;
  private loading: Promise<void> | null = null;
  private failed = false;
  private lastTs = 0;

  /** Starts loading the model once; detection returns nothing until it is ready. */
  load(): Promise<void> {
    this.loading ??= (async () => {
      try {
        const { FaceDetector: Detector, FilesetResolver } = await import('@mediapipe/tasks-vision');
        const files = await FilesetResolver.forVisionTasks(TASKS_VISION_WASM);
        this.detector = await Detector.createFromOptions(files, {
          baseOptions: { modelAssetPath: FACE_DETECTOR, delegate: 'CPU' },
          runningMode: 'VIDEO',
          minDetectionConfidence: 0.5,
        });
      } catch (err) {
        this.failed = true;
        logger.warn('[AutoFrame] face detector could not start; the picture stays whole', { err: String(err) });
      }
    })();
    return this.loading;
  }

  get unavailable(): boolean {
    return this.failed;
  }

  /** Faces in the element's current frame, or null when nothing could be read (not loaded, no frame). */
  detect(video: HTMLVideoElement): FaceBox[] | null {
    const d = this.detector;
    if (!d || video.readyState < 2 || !video.videoWidth) return null;
    const ts = Math.max(this.lastTs + 1, Math.round(performance.now()));
    this.lastTs = ts;
    try {
      const r = d.detectForVideo(video, ts);
      const boxes = r.detections.map((x) => x.boundingBox).filter((b): b is NonNullable<typeof b> => !!b);
      return facesFrom(boxes, video.videoWidth, video.videoHeight);
    } catch (err) {
      logger.warn('[AutoFrame] detection failed on a frame', { err: String(err) });
      return null;
    }
  }

  close(): void {
    try { this.detector?.close(); } catch { /* already closed */ }
    this.detector = null;
  }
}
