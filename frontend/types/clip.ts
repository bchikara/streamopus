/** Mirrors backend/src/models/Clip.ts. Keep the two in step. */

export type ClipStatus = 'suggested' | 'rendering' | 'ready' | 'error' | 'discarded';

/** The inputs behind `score`, so the UI can justify a ranking instead of
 *  asserting one. */
export interface ClipSignals {
  paceRatio: number;
  hookCount: number;
  questionCount: number;
  meanConfidence: number;
  durationSec: number;
}

export interface Clip {
  _id: string;
  recordingId: string;
  projectId: string;

  startSec: number;
  endSec: number;

  transcript: string;
  title: string;

  /**
   * 0-100 heuristic ranking over transcript signals. Deliberately NOT
   * "virality" — it does not predict performance, and the UI must not imply it
   * does. See docs/UX_IMPROVEMENT_BACKLOG.md P0-1 for why overclaiming here is
   * the exact trust problem we already fixed once.
   */
  score: number;
  signals: ClipSignals;

  status: ClipStatus;

  /** Present only once status is 'ready'. */
  url?: string;
  aspectRatio?: string;
  size?: number;

  /** Present when status is 'error' — why the render failed. */
  error?: string;

  detectorVersion: string;
  rendererVersion?: string;
  createdAt: string;
  updatedAt: string;
}
