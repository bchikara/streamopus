'use client';

import { useSyncExternalStore } from 'react';
import { recordingOrchestrator } from './RecordingOrchestrator';
import { takeJournal } from './takeJournal';
import { logger } from '@/lib/logger';
import { API_BASE_URL } from '@/lib/api-config';
import type { RecordingQualitySettings } from '@/types/recording';

/**
 * Finishes take uploads this device still holds, from any signed-in Cue page
 * (Dropbox / Google Drive: uploads carry on in the background wherever you
 * are in the app, with one small status line). Before this, the crash journal
 * (lib/recording/takeJournal.ts) was only adopted when the person opened the
 * studio again (hooks/useGuestRecordingTrigger.ts onRecordingStateSync ->
 * RecordingOrchestrator.recoverAbandoned), so a take left by a closed tab
 * stayed "processing" until they happened to rejoin that session.
 *
 * Each take goes through RecordingOrchestrator.recoverTake: the same TakeRun
 * path the studio uses, continuing each segment's upload under its original
 * part numbers and declaring the take. A take still recording or uploading in
 * another tab is skipped (lib/recording/takeLock.ts).
 */

/** Recovery records nothing new; these only fill the run's options. */
const QUALITY: RecordingQualitySettings = { videoQuality: '1080p', streamingQuality: '720p', audioQuality: 'high', noiseReduction: true, autoVolume: true };

export interface ResumeState {
  /** Takes this device holds a local copy of (for "Resume upload" on the matching row). */
  local: ReadonlySet<string>;
  /** Takes being finished in this tab right now. */
  running: ReadonlySet<string>;
  /** Takes finished in this tab since it opened (the status line says so briefly). */
  finished: number;
}

let state: ResumeState = { local: new Set(), running: new Set(), finished: 0 };
const listeners = new Set<() => void>();
const set = (next: Partial<ResumeState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
let watching = false;

function watchSettled(onSettled: () => void): void {
  if (watching) return;
  watching = true;
  recordingOrchestrator.onComplete((takeId) => {
    if (!state.running.has(takeId)) return;
    const running = new Set(state.running); running.delete(takeId);
    set({ running, finished: state.finished + 1 });
    onSettled();
  });
}

/** Re-reads which takes this device holds. */
export async function refreshLocal(participantId: string): Promise<ReadonlySet<string>> {
  const local = new Set(await takeJournal.pendingTakes(participantId));
  set({ local });
  return local;
}

/**
 * The server already holds this person's part of the take, assembled from their own recording: the journal
 * is a leftover, so it is deleted without sending anything. A part the server finished without the device
 * (`auto`, services/autoDeclare.ts) is still sent: the device's full recording replaces the backup stretch.
 */
async function serverHasIt(takeId: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/recordings/takes/${encodeURIComponent(takeId)}/status`, { credentials: 'include' });
    if (!res.ok) return false;
    const body = (await res.json()) as { status?: string; auto?: boolean; locked?: boolean };
    // Approved or in the Trash: nothing may replace it now, so the copy here is not sent either.
    return Boolean(body.locked) || (body.status === 'ready' && !body.auto);
  } catch {
    return false;
  }
}

/** Finishes one take here. 'busy': another tab (or this one) is already on it; 'none': nothing left to send. */
export async function resumeTake(participantId: string, takeId: string, onSettled: () => void): Promise<'started' | 'busy' | 'none'> {
  watchSettled(onSettled);
  if (state.running.has(takeId)) return 'busy';
  if (await serverHasIt(takeId)) {
    await takeJournal.dropTake(takeId, participantId);
    await refreshLocal(participantId);
    return 'none';
  }
  try {
    const r = await recordingOrchestrator.recoverTake(participantId, takeId, QUALITY);
    if (r === 'started') set({ running: new Set(state.running).add(takeId) });
    return r;
  } catch (err) {
    logger.warn('[BackgroundResume] could not resume a take', { takeId, error: String(err) });
    return 'none';
  }
}

/** Every take this device holds, oldest first; called once a signed-in page opens. */
export async function resumeAll(participantId: string, onSettled: () => void): Promise<void> {
  for (const takeId of await refreshLocal(participantId)) {
    if (!state.running.has(takeId)) await resumeTake(participantId, takeId, onSettled);
  }
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = () => state;
const EMPTY: ResumeState = { local: new Set(), running: new Set(), finished: 0 };

export function useResumeState(): ResumeState {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}
