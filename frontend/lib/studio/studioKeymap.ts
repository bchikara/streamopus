import type { Action, PresetId } from '../edit/keymap';

/**
 * The studio's rebindable keys, in the editor keymap's shape (lib/edit/keymap.ts),
 * so the same rules (reserved browser keys, conflicts, reset) and the same
 * Settings list apply. Defaults are Riverside's and Discord's single keys:
 * M mic, V camera, H hand, K mark, Shift+K take a mark back, ? the list.
 * Holding Space to talk is fixed (a hold, not a press) and listed as such.
 * A key a scene uses as its hotkey still switches that scene first
 * (components/studio/StudioShortcuts.tsx).
 */

const one = (key: string): Record<PresetId, string[]> => ({ cue: [key], premiere: [key] });

export const STUDIO_ACTIONS: ReadonlyArray<Action> = [
  { id: 'studio.mic', group: 'Studio', label: 'Mute or unmute your mic', keys: one('m') },
  { id: 'studio.camera', group: 'Studio', label: 'Turn your camera on or off', keys: one('v') },
  { id: 'studio.hand', group: 'Studio', label: 'Raise or lower your hand (guests and producers)', keys: one('h') },
  { id: 'studio.mark', group: 'Studio', label: 'Mark this moment of the recording', keys: one('k') },
  { id: 'studio.unmark', group: 'Studio', label: 'Take back your last mark', keys: one('shift+k') },
  { id: 'studio.help', group: 'Studio', label: 'Show the keyboard shortcuts', keys: one('?') },
];

/** Keys the studio keeps that cannot be rebound (shown in the lists). */
export const STUDIO_FIXED: ReadonlyArray<[string, string]> = [['Space (hold)', 'Talk while muted (producers: push-to-talk)']];
