import { useSyncExternalStore } from 'react';

/**
 * Whether "Also save the finished show" is on for a session (backend
 * services/programRecording.ts). The record menu owns the setting; the studio
 * reads this copy to decide whether scenes matter (lib/studio/sceneVisibility.ts).
 * Keyed by session so a value never carries into another studio.
 */

interface Snapshot { sessionId: string; on: boolean }

let snapshot: Snapshot = { sessionId: '', on: false };
const listeners = new Set<() => void>();

export const programRecordingStore = {
  get: (): Snapshot => snapshot,
  set(sessionId: string, on: boolean) {
    if (snapshot.sessionId === sessionId && snapshot.on === on) return;
    snapshot = { sessionId, on };
    listeners.forEach((l) => l());
  },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};

/** True while the finished show is set to be saved for this session. */
export function useProgramRecordingOn(sessionId: string): boolean {
  const s = useSyncExternalStore(programRecordingStore.subscribe, programRecordingStore.get, programRecordingStore.get);
  return s.sessionId === sessionId && s.on;
}
