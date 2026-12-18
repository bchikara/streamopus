/**
 * The chat's own line when recording starts or stops (Microsoft Teams writes
 * "Sam started recording" into the meeting chat). Pure, so
 * __checks__/recording-announce.check.ts runs it with nothing started.
 */

export const SYSTEM_USER_ID = 'system';
const MAX_NAME = 80;

/** "Sam started recording" / "Sam stopped recording"; "Recording stopped" when nobody pressed Stop (the host left). */
export function recordingChatLine(name: string | null | undefined, on: boolean): string {
  const who = (name ?? '').trim().slice(0, MAX_NAME);
  if (!who) return on ? 'Recording started' : 'Recording stopped';
  return `${who} ${on ? 'started' : 'stopped'} recording`;
}

/** "Sam turned on notes" (mtg-plain-call), or "Notes turned on" without a name. */
export function notesChatLine(name: string | null | undefined): string {
  const who = (name ?? '').trim().slice(0, MAX_NAME);
  return who ? `${who} turned on notes` : 'Notes turned on';
}

/** Whether the session is recording right now: a show's take, or a meeting's composite recording. */
export function recordingNow(s: { recordingActive?: boolean | null; programRecording?: { egressId?: string | null } | null; kind?: string | null } | null | undefined): boolean {
  if (!s) return false;
  if (s.recordingActive) return true;
  return s.kind === 'meeting' && Boolean(s.programRecording?.egressId);
}
