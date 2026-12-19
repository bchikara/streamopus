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

/** A take quiet this long is not coming back on its own: say it did not finish. */
export const UPLOAD_ABANDON_MS = 7 * 24 * 60 * 60 * 1000;
/** Every upload arrived and the server is putting the take together: longer than this and it is stuck. */
export const ASSEMBLY_STALL_MS = 60 * 60 * 1000;

/**
 * Where a take that is still "processing" really stands (Today, the Library, Needs you).
 *   uploading  parts arrived recently, the studio is recording it, or the server is assembling it
 *   stalled    nothing for UPLOAD_STALL_MS; the device that recorded it may still hold the rest
 *   abandoned  quiet past UPLOAD_ABANDON_MS, nothing ever arrived, or assembly never ended
 */
export type TakeUploadState = 'uploading' | 'stalled' | 'abandoned';

export interface TakeUploadInput {
  /** The take is still processing; a ready or failed take has no upload state. */
  processing: boolean;
  /** Latest sign of life (ms): a part landing, a part declared, the take starting. */
  lastActivityMs: number;
  now: number;
  /** The studio is still recording this take. */
  recording: boolean;
  /** Any upload of the take is still open (the device may send more). */
  open: boolean;
  /** Anything arrived: a part, a finished upload, a ready track, a length. */
  hasMedia: boolean;
  /** Someone declared their part and the server is assembling it. */
  assembling: boolean;
}

export function takeUploadState(s: TakeUploadInput): TakeUploadState | null {
  if (!s.processing) return null;
  if (s.recording) return 'uploading';
  const quiet = s.now - s.lastActivityMs;
  if (quiet < UPLOAD_STALL_MS) return 'uploading';
  if (quiet >= UPLOAD_ABANDON_MS) return 'abandoned';
  if (!s.open && s.assembling) return quiet < ASSEMBLY_STALL_MS ? 'uploading' : 'abandoned';
  if (!s.open && !s.hasMedia) return 'abandoned';
  return 'stalled';
}

/** The uploader's own line (guests included): their recording did not finish, and where to fix it. */
export function uploaderNoticeText(showName: string): { title: string; body: string } {
  return {
    title: `Your recording from ${showName} did not finish uploading`,
    body: 'Open Cue on the device you recorded on. It finishes uploading from there.',
  };
}

export const uploaderNoticeKey = (clientId: string, userId: string): string => `upload_unfinished_self:${clientId}:${userId}`.slice(0, 200);
