/**
 * When a meeting saves the mic or camera state as the person's choice (the
 * one a refresh rejoins with, components/studio/meeting/MeetingStudio.tsx
 * useKeepDeviceChoice). Only a change that follows a choice counts: a press
 * of the dock button or its keyboard shortcut (M, V, Space to talk), or the
 * host's mute. A change with no choice behind it (teardown on a reload, a
 * dropped connection, a device stopping) is never saved, and nothing is saved
 * once the page is unloading.
 *
 * Pure: __checks__/large-meeting.check.mjs.
 */

/** How long after a press (or a host's mute) the device may take to change and still count as that choice. */
export const CHOICE_MS = 15_000;

export function savesChoice(i: { choseAt: number; now: number; leaving: boolean }): boolean {
  if (i.leaving || i.choseAt <= 0) return false;
  return i.now - i.choseAt <= CHOICE_MS;
}
