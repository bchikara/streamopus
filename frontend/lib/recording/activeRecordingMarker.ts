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

/**
 * The marker lives in localStorage, which every tab of the app shares, so a
 * second tab (the scene editor, the dashboard) would read a take that is still
 * running as interrupted. The recording tab therefore holds a Web Lock for as
 * long as it records and uploads; a lock is released by the browser when its
 * tab closes or crashes, so "marker but no lock" means the take really was cut
 * off. Without Web Locks (very old browsers) the old behaviour stays.
 */
const LIVE_LOCK = 'opus:recording-live';

export function holdRecordingLock(): () => void {
  let release: () => void = () => undefined;
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return release;
  const held = new Promise<void>((resolve) => { release = resolve; });
  void locks.request(LIVE_LOCK, () => held).catch((err: unknown) => logger.warn('Could not hold the recording lock', err));
  return () => release();
}

export async function recordingLiveInAnotherTab(): Promise<boolean> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return false;
  try {
    const state = await locks.query();
    return (state.held ?? []).some((l) => l.name === LIVE_LOCK);
  } catch {
    return false;
  }
}
