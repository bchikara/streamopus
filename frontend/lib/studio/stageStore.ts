import { useSyncExternalStore } from 'react';
import type { StageState, Talkback } from './routing';

/**
 * The room's stage state (from the server's `stage-state` event) and the
 * latest device report from each guest (`backstage-status`, host and
 * producers only). A tiny external store so the studio context, the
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
  /** Their recording's upload, so the host knows when they're safe to leave. */
  upload?: { pending: number; percent: number | null; failed: number; completed: number };
  at: number;
}

interface Snapshot { state: StageState | null; statuses: Record<string, GuestStatus> }

let snapshot: Snapshot = { state: null, statuses: {} };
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
  setStatus(userId: string, status: GuestStatus) { snapshot = { ...snapshot, statuses: { ...snapshot.statuses, [userId]: status } }; emit(); },
  reset() { snapshot = { state: null, statuses: {} }; emit(); },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};

export function useStage(): Snapshot {
  return useSyncExternalStore(stageStore.subscribe, stageStore.get, stageStore.get);
}
