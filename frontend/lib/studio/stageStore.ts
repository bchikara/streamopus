import { useSyncExternalStore } from 'react';
import type { NextScene, StageState, Talkback } from './routing';
import type { UploadReport } from '@/lib/recording/uploadProgress';

/**
 * The room's stage state (from the server's `stage-state` event) and the
 * latest device report from each guest (`backstage-status`, host and
 * producers only), and each recorded person's upload (`upload-status`). A tiny external store so the studio context, the
 * recording trigger and the UI all read one copy.
 */

export interface GuestStatus {
  micLabel: string;
  camLabel: string;
  outputLabel: string;
  micOn: boolean;
  camOn: boolean;
  /** Peak level over the last second, 0..1. */
  micLevel: number;
  headphones: boolean;
  micPermission: 'granted' | 'denied' | 'prompt' | 'unknown';
  camPermission: 'granted' | 'denied' | 'prompt' | 'unknown';
  device: string;
  at: number;
}

export interface PersonUploadReport extends UploadReport { at: number }
interface Snapshot { state: StageState | null; statuses: Record<string, GuestStatus>; uploads: Record<string, PersonUploadReport> }

let snapshot: Snapshot = { state: null, statuses: {}, uploads: {} };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const stageStore = {
  get: (): Snapshot => snapshot,
  setState(state: StageState | null) { snapshot = { ...snapshot, state }; emit(); },
  /** Push-to-talk changes arrive on their own (`talkback-state`), lighter than a whole stage state. */
  setTalkback(sessionId: string, talkback: Talkback[]) {
    if (snapshot.state?.sessionId !== sessionId) return;
    snapshot = { ...snapshot, state: { ...snapshot.state, talkback } }; emit();
  },
  /** The crew's lined-up scene changes on its own (`next-scene`, control room only). */
  setNext(sessionId: string, next: NextScene | null) {
    if (snapshot.state?.sessionId !== sessionId) return;
    snapshot = { ...snapshot, state: { ...snapshot.state, next } }; emit();
  },
  setStatus(userId: string, status: GuestStatus) { snapshot = { ...snapshot, statuses: { ...snapshot.statuses, [userId]: status } }; emit(); },
  setUpload(userId: string, report: PersonUploadReport) { snapshot = { ...snapshot, uploads: { ...snapshot.uploads, [userId]: report } }; emit(); },
  reset() { snapshot = { state: null, statuses: {}, uploads: {} }; emit(); },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};

/** Everything, including each guest's once-a-second device report: only for the backstage strip. */
export function useStage(): Snapshot {
  return useSyncExternalStore(stageStore.subscribe, stageStore.get, stageStore.get);
}

const getState = () => snapshot.state;
const getUploads = () => snapshot.uploads;

/**
 * Just the stage state. Guests' device reports arrive once a second each; a
 * component reading only the stage state (HostView's hooks: backstage, scenes,
 * show, attendee, guest rules) no longer re-renders for them.
 */
export function useStageState(): StageState | null {
  return useSyncExternalStore(stageStore.subscribe, getState, getState);
}

/** Just the upload reports (they change during and after a take, not every second). */
export function useStageUploads(): Record<string, PersonUploadReport> {
  return useSyncExternalStore(stageStore.subscribe, getUploads, getUploads);
}
