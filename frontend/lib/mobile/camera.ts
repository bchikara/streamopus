/**
 * Phone camera helpers: which way a camera faces, the one to flip to, and
 * whether the camera died while the tab was in the background.
 *
 * iOS Safari stops the camera when the tab is hidden (another app, the lock
 * screen, a call) and does not always bring it back; the track then reads
 * `ended`, or stays `muted` with no frames. Meet and FaceTime on the web show a
 * tap-to-resume prompt at that point, because a fresh getUserMedia is most
 * reliable from a user tap.
 */

export type Facing = 'front' | 'back';

export interface CameraInfo { deviceId: string; label: string }

/** From the label phones give their cameras ("Front Camera", "camera2 1, facing back", "Back Ultra Wide Camera"). */
export function facingOf(label: string | undefined | null): Facing | null {
  const l = (label ?? '').toLowerCase();
  if (!l) return null;
  if (/\b(front|user|selfie|facetime)\b|facing front/.test(l)) return 'front';
  if (/\b(back|rear|environment)\b|facing back/.test(l)) return 'back';
  return null;
}

/**
 * The camera a Flip button switches to: the first camera facing the other way
 * from the current one. Null when there is nothing to flip to (a laptop, or a
 * phone that does not name its cameras).
 */
export function flipTarget(cameras: CameraInfo[], currentId: string | null | undefined): CameraInfo | null {
  const current = cameras.find((c) => c.deviceId === currentId) ?? cameras[0];
  if (!current) return null;
  const facing = facingOf(current.label);
  if (!facing) return null;
  const want: Facing = facing === 'front' ? 'back' : 'front';
  // Prefer the plain camera over ultra wide / telephoto / dual lenses.
  const other = cameras.filter((c) => c.deviceId !== current.deviceId && facingOf(c.label) === want);
  return other.find((c) => !/ultra|tele|dual|triple|wide/i.test(c.label)) ?? other[0] ?? null;
}

export interface TrackLike { readyState: string; muted: boolean; enabled: boolean }

/** The camera should be on but gives no picture: ended, or muted by the system (not by the person). */
export function cameraNeedsResume(track: TrackLike | null | undefined, cameraOn: boolean): boolean {
  if (!cameraOn) return false;
  if (!track) return true;
  if (track.readyState === 'ended') return true;
  return track.muted && track.enabled;
}
