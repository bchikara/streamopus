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
/** The value this person just switched to themselves, until the server's `recording-mode` for it arrives. */
let mine: boolean | null = null;

export const recordingModeStore = {
  get: (): Snapshot => snapshot,
  set(audioOnly: boolean) {
    if (snapshot.known && snapshot.audioOnly === audioOnly) return;
    snapshot = { audioOnly, known: true };
    listeners.forEach((l) => l());
  },
  /** This person flipped the switch: set it now, and remember that the coming event is their own. */
  flip(audioOnly: boolean) { mine = audioOnly; recordingModeStore.set(audioOnly); },
  /** Whether a `recording-mode` event with this value is this person's own flip (asked once per event). */
  takeMine(audioOnly: boolean): boolean { const own = mine === audioOnly; mine = null; return own; },
  reset() { snapshot = { audioOnly: false, known: false }; mine = null; listeners.forEach((l) => l()); },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};

/** True while the session is in audio-only mode. */
export function useAudioOnly(): boolean {
  return useSyncExternalStore(recordingModeStore.subscribe, recordingModeStore.get, recordingModeStore.get).audioOnly;
}

/**
 * Whether a `recording-mode` event is news for this person (the 5 s "Audio only is on/off" line):
 * the mode really changed (`changed`, absent = yes), someone else flipped it, and "off" only when they
 * knew it was on. Never judged by the value held before: the entry read can answer after the host's
 * write and before this event, and then holds the new value although nobody told this person.
 */
export function isModeNews(e: { audioOnly: boolean; changed?: boolean }, own: boolean, knownBefore: boolean): boolean {
  return e.changed !== false && !own && (knownBefore || e.audioOnly);
}
