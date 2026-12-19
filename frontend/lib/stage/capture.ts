/**
 * Capturing the host's own sources, shared by the editor's previews and the
 * studio's publishing (components/studio/backstage/useSceneSources.ts).
 */

/** getUserMedia constraints for a device key (camera:<video>[+<audio>] or audio:<id>). */
export function deviceConstraints(key: string): MediaStreamConstraints {
  const [kind, rest] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  if (kind === 'audio') return { audio: { deviceId: { exact: rest }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } };
  const [video, audio] = rest.split('+');
  return {
    video: { deviceId: { exact: video }, width: 1920, height: 1080 },
    audio: audio ? { deviceId: { exact: audio }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
  };
}

/** Phones and some browsers cannot share a screen at all. */
export const canShareScreen = (): boolean => typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

/** Only Chromium browsers (Chrome, Edge, Brave, Arc) can share a tab's or the computer's sound. */
export const canShareSound = (): boolean => canShareScreen() && typeof navigator !== 'undefined' && /Chrome|Chromium|Edg\//.test(navigator.userAgent) && !/Firefox|FxiOS|CriOS/.test(navigator.userAgent);

/** Ask the browser for a screen, window or tab (with its sound when it can). Video is dropped for sound-only sources. */
export async function pickCapture(soundOnly: boolean): Promise<MediaStream | null> {
  if (!canShareScreen()) return null;
  const opts = { video: true, audio: true, systemAudio: 'include' } as DisplayMediaStreamOptions;
  const s = await navigator.mediaDevices.getDisplayMedia(opts).catch(() => null);
  if (!s) return null;
  if (soundOnly) s.getVideoTracks().forEach((t) => { t.stop(); s.removeTrack(t); });
  return s;
}
