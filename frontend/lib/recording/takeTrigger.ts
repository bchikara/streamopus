/**
 * Who records locally when a take starts, whoever pressed Record (host or
 * producer): everyone on stage, the host included (the host is always on
 * stage). Producers run the show off camera and are never recorded; backstage
 * guests are not recorded until brought on.
 */

export type TakeRole = 'host' | 'producer' | 'guest';
export type TakeStartDecision = 'start' | 'already-recording' | 'not-recorded';

export interface TakeStartInput {
  readonly role: TakeRole;
  /** On stage in the latest stage state (ignored for the host, who is always on stage). */
  readonly onStage: boolean;
  /** The take this browser is recording right now (not one that only still uploads); null when idle. */
  readonly recordingTakeId: string | null;
  /** The take the room started. */
  readonly takeId: string;
  /**
   * The webinar's recording policy lets guests keep a local copy (backend
   * utils/recordingPolicy.ts). False: a guest's browser records nothing; the
   * server refuses their segments anyway. Absent = allowed (older servers).
   */
  readonly guestLocal?: boolean;
}

export function takeStartDecision(input: TakeStartInput): TakeStartDecision {
  if (input.role === 'producer') return 'not-recorded';
  if (input.role === 'guest' && !input.onStage) return 'not-recorded';
  if (input.role === 'guest' && input.guestLocal === false) return 'not-recorded';
  // The host who pressed Record started locally already; the room's echo must not restart it.
  if (input.recordingTakeId === input.takeId) return 'already-recording';
  return 'start';
}

/**
 * The host's recorder should be running but is not: the room records the take
 * without the host's own track. Shown as a warning, never silently.
 */
export function hostTrackMissing(input: { role: TakeRole; roomRecording: boolean; selfRecording: boolean }): boolean {
  return input.role === 'host' && input.roomRecording && !input.selfRecording;
}
