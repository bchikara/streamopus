import { useSyncExternalStore } from 'react';

/**
 * Whether this session records audio only (backend services/recordingMode.ts).
 * A tiny external store, like stageStore: the recorder, the record menu, the
 * tiles and the top bar all read one copy. `known` is false until the server
 * has answered, so nothing claims a mode it has not been told.
 */

interface Snapshot { audioOnly: boolean; known: boolean }

let snapshot: Snapshot = { audioOnly: false, known: false };
const listeners = new Set<() => void>();

export const recordingModeStore = {
  get: (): Snapshot => snapshot,
  set(audioOnly: boolean) {
    if (snapshot.known && snapshot.audioOnly === audioOnly) return;
    snapshot = { audioOnly, known: true };
    listeners.forEach((l) => l());
  },
  reset() { snapshot = { audioOnly: false, known: false }; listeners.forEach((l) => l()); },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};

/** True while the session is in audio-only mode. */
export function useAudioOnly(): boolean {
  return useSyncExternalStore(recordingModeStore.subscribe, recordingModeStore.get, recordingModeStore.get).audioOnly;
}
