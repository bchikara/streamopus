'use client';

import { logger } from '@/lib/logger';

/**
 * Persistent "a recording is in progress" marker. Written when recording
 * starts, cleared only after every upload lands. If a page load ever finds
 * it with no live recording, the previous session died mid-recording — the
 * RecordingSafetyOverlays banner tells the user honestly instead of losing
 * the take in silence. (Survival of the footage itself needs the chunked
 * model — see LAUNCH_READINESS §4.4; this is acknowledgment, not recovery.)
 */
export const ACTIVE_RECORDING_KEY = 'opus:active-recording';

export interface ActiveRecordingMarker {
  recordingId: string;
  sessionId: string;
  projectId: string;
  participantId: string;
  startTime: number;
  title?: string;
}

export function writeActiveRecordingMarker(marker: ActiveRecordingMarker): void {
  try {
    localStorage.setItem(ACTIVE_RECORDING_KEY, JSON.stringify(marker));
  } catch (err) {
    logger.warn('Could not persist active-recording marker', err);
  }
}

export function clearActiveRecordingMarker(): void {
  try {
    localStorage.removeItem(ACTIVE_RECORDING_KEY);
  } catch (err) {
    logger.warn('Could not clear active-recording marker', err);
  }
}
