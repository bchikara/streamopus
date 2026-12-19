/**
 * Where the running take began, on this device's clock. The server sends its
 * own clock twice (when the take started, and "now" as it replies), so the
 * difference corrects for this device's clock being off; network delay is
 * the remaining error, a few tens of milliseconds.
 */
export function takeOriginFrom(d: { recordingStartTime?: number | null; participantJoinTime?: number }, now = Date.now()): number | undefined {
  if (!Number.isFinite(d.recordingStartTime) || !Number.isFinite(d.participantJoinTime)) return undefined;
  const skew = (d.participantJoinTime as number) - now;
  return Math.min((d.recordingStartTime as number) - skew, now);
}
