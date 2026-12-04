/**
 * A webinar's recording policy (tracker web-recording-policy), set by the host
 * on the webinar page and enforced on the server:
 * - hostOnly: only the host starts, stops, pauses or counts down a take
 *   (Zoom Webinars: panelists record only with the host's permission, given
 *   per person; here one switch, since producers otherwise run the take).
 * - guestLocal: guests and producers keep a local copy of their own camera
 *   and mic on their device while recording (Riverside's local recording).
 *   Off, their browsers record nothing and their take segments are refused:
 *   their part comes from the finished-show recording and the server's backup
 *   copy, so no copy of the show is left on a guest's computer.
 * - watermark: the viewer's email drawn over the watch page player and the
 *   replay (Vimeo/VdoCipher-style dynamic watermark). A deterrent against
 *   re-uploads, drawn in the browser; not DRM and not burned into the file.
 * Pure; the role comes from the session's access list, never the payload.
 */

export interface RecordingPolicy { hostOnly: boolean; guestLocal: boolean; watermark: boolean }

export const RECORDING_POLICY_DEFAULTS: RecordingPolicy = { hostOnly: false, guestLocal: true, watermark: false };

export type PolicyRole = 'host' | 'producer' | 'guest';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

/** Stored policy with defaults (sessions without a webinar, or webinars made before this). */
export function recordingPolicyOf(stored: unknown): RecordingPolicy {
  const s = isObj(stored) ? stored : {};
  return {
    hostOnly: bool(s.hostOnly, RECORDING_POLICY_DEFAULTS.hostOnly),
    guestLocal: bool(s.guestLocal, RECORDING_POLICY_DEFAULTS.guestLocal),
    watermark: bool(s.watermark, RECORDING_POLICY_DEFAULTS.watermark),
  };
}

/** A host's change merged over the stored one; unknown keys and non-booleans are ignored. */
export function recordingPolicyPatch(raw: unknown, prev: unknown): RecordingPolicy | null {
  if (!isObj(raw)) return null;
  const base = recordingPolicyOf(prev);
  return recordingPolicyOf({ ...base, ...Object.fromEntries(Object.entries(raw).filter(([k, v]) => k in base && typeof v === 'boolean')) });
}

/** May this role start, stop, pause or count down a take? Guests never; producers unless host-only. */
export function mayControlRecording(role: PolicyRole | null, p: RecordingPolicy): boolean {
  if (role === 'host') return true;
  if (role === 'producer') return !p.hostOnly;
  return false;
}

/** May this person's browser keep a local recording of their own camera and mic? The host always. */
export function mayRecordLocally(role: PolicyRole | null, p: RecordingPolicy): boolean {
  if (role === 'host') return true;
  if (role === 'guest' || role === 'producer') return p.guestLocal;
  return false;
}

export const HOST_ONLY_MESSAGE = 'Only the host can record this show.';
export const NO_LOCAL_MESSAGE = 'The host records this show on the server, so nothing is saved on your device.';
