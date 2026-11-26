/**
 * "Upload from <name> didn't finish": the rules behind the one inbox line a
 * host gets about a take upload that stopped (services/uploadNotice.ts does
 * the reads and writes). Pure, so utils/__checks__/upload-notice.check.ts
 * can walk every order of events.
 *
 * One line per person per take (dedupe key below). It moves on instead of
 * piling up: a stall that later ends in a take with gaps, or a failed
 * assembly, retitles the same line; the upload finishing after all removes it.
 */

/** No part has landed for this long, the take was never declared, and the studio is no longer recording. */
export const UPLOAD_STALL_MS = 15 * 60 * 1000;
/** Older uploads are left alone: the in-flight list and the crash journal cover them. */
export const UPLOAD_WATCH_WINDOW_MS = 24 * 60 * 60 * 1000;

/** stalled: nothing arriving; gaps: the take was saved with parts that never arrived; failed: the take could not be put together. */
export type UploadNoticeStage = 'stalled' | 'gaps' | 'failed';
export type UploadNoticeEvent = UploadNoticeStage | 'complete';
export type UploadNoticeAction = 'create' | 'retitle' | 'remove' | 'skip';

const FINAL: ReadonlySet<UploadNoticeStage> = new Set(['gaps', 'failed']);

export const uploadNoticeKey = (clientId: string, userId: string): string => `upload_unfinished:${clientId}:${userId}`.slice(0, 200);

export function isNoticeStage(v: unknown): v is UploadNoticeStage {
  return v === 'stalled' || v === 'gaps' || v === 'failed';
}

/** What to do with the line, given the one already there (null: none). */
export function uploadNoticeAction(prev: UploadNoticeStage | null, event: UploadNoticeEvent): UploadNoticeAction {
  if (event === 'complete') return prev ? 'remove' : 'skip';
  if (!prev) return 'create';
  if (event === 'stalled') return 'skip';
  if (prev === event) return 'skip';
  // A stall that ended badly, or one final outcome replaced by a later one (a re-declared take).
  return FINAL.has(event) ? 'retitle' : 'skip';
}

export interface StallInput {
  /** Latest activity (ms) over every upload of this person's take. */
  lastActivityMs: number;
  now: number;
  /** Uploads of the take still open (not completed or aborted). */
  open: boolean;
  /** This person's part of the take on the server; null when the take was never declared. */
  part: 'assembling' | 'ready' | 'error' | null;
  /** The studio is still recording: a slow audio part can take minutes, so wait for the take to end. */
  recording: boolean;
}

/** A stalled upload: open, quiet for UPLOAD_STALL_MS, not declared, not recording, and inside the watch window. */
export function isStalled(s: StallInput): boolean {
  if (!s.open || s.part !== null || s.recording) return false;
  const quiet = s.now - s.lastActivityMs;
  return quiet >= UPLOAD_STALL_MS && quiet <= UPLOAD_WATCH_WINDOW_MS;
}

/** The line's words. `who` null: the host's own upload. */
export function uploadNoticeText(stage: UploadNoticeStage, who: string | null, gaps = 0): { title: string; body: string } {
  const title = who ? `Upload from ${who} didn't finish` : "Your upload didn't finish";
  const their = who ? 'their' : 'your';
  if (stage === 'gaps') {
    const n = Math.max(1, gaps);
    return { title, body: `The take is saved with ${n} ${n === 1 ? 'gap' : 'gaps'} where ${their} recording did not arrive.` };
  }
  if (stage === 'failed') return { title, body: `The take could not be put together from ${their} recording.` };
  return { title, body: `Nothing has arrived for ${Math.round(UPLOAD_STALL_MS / 60000)} minutes. It continues if ${who ? 'they open' : 'you open'} Cue again on the same device.` };
}
