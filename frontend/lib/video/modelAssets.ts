import type { PowerLevel } from './cameraEffects';

/**
 * Where the camera-effect models and MediaPipe's WASM runtime are served from: Cue's own origin,
 * under public/mediapipe, never Google's servers (storage.googleapis.com, cdn.jsdelivr.net).
 * Background blur, image backgrounds and the editor's background removal all load from here,
 * so they work on a local network with no internet and no camera frame or model call leaves Cue.
 *
 * The files, their versions and SHA-256 sums are pinned in public/mediapipe/MANIFEST.json;
 * lib/video/__checks__/model-assets.check.mjs fails when a file is missing, changed or unlisted,
 * or when the installed @mediapipe/tasks-vision is not the vendored version.
 * To update: docs/legal/AI_NO_TRAINING.md "Camera effects" has the steps.
 */

/** Must equal the installed @mediapipe/tasks-vision (the WASM and its JS loader are one build). */
export const TASKS_VISION_VERSION = '0.10.14';

const BASE = '/mediapipe';

/** The folder FilesetResolver.forVisionTasks reads vision_wasm_internal.{js,wasm} (and the no-SIMD pair) from. */
export const TASKS_VISION_WASM = `${BASE}/tasks-vision-${TASKS_VISION_VERSION}`;

/** Selfie segmenter, float16 version 1 (Apache-2.0): 256x256 input. */
export const SELFIE_SEGMENTER = `${BASE}/selfie_segmenter.tflite`;
/** The landscape variant (256x144 input), the low-power step. */
export const SELFIE_SEGMENTER_LANDSCAPE = `${BASE}/selfie_segmenter_landscape.tflite`;
/** BlazeFace short range, float16 version 1 (Apache-2.0): the face detector behind live auto-framing (faceTracker.ts). */
export const FACE_DETECTOR = `${BASE}/blaze_face_short_range.tflite`;

/** The model for a power level: the landscape one once frames keep missing their budget (cameraEffects nextPowerLevel). */
export function segmenterModelFor(level: PowerLevel): string {
  return level === 'low' ? SELFIE_SEGMENTER_LANDSCAPE : SELFIE_SEGMENTER;
}
