/**
 * How your microphone is processed before anyone hears or records it, on this
 * computer (Zoom's "Original sound for musicians", Discord's Voice processing).
 * All on suits a laptop mic in a normal room; a good mic in a treated room, or
 * music, sounds better with them off.
 */
export interface StudioSound { echoCancellation: boolean; noiseSuppression: boolean; autoGainControl: boolean }

const KEY = 'cue:studio-sound';
export const STUDIO_SOUND_DEFAULT: StudioSound = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

export function readStudioSound(): StudioSound {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...STUDIO_SOUND_DEFAULT, ...(JSON.parse(raw) as Partial<StudioSound>) } : STUDIO_SOUND_DEFAULT;
  } catch { return STUDIO_SOUND_DEFAULT; }
}

export function writeStudioSound(next: StudioSound): void {
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* this session only */ }
}
