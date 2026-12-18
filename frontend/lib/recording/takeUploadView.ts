/**
 * The words for a take whose upload has not finished, the same on Today, the
 * Library and Needs you. The state comes from the server (backend
 * utils/uploadNotice.ts takeUploadState, sent as `upload` on each take).
 *
 * Pattern (Google Drive / Dropbox upload panels, Riverside, Loom): a spinner
 * only while bytes are really moving; a paused upload says where it can be
 * finished, with Resume only on the device that holds the copy; an upload
 * that will not finish offers Keep what arrived or Remove. Never "keep it
 * open" weeks later.
 */

export type TakeUploadState = 'uploading' | 'stalled' | 'abandoned';
export interface TakeUpload { state: TakeUploadState; lastActivityAt: string; clientId: string | null; arrived: boolean }

export interface UploadLine {
  text: string;
  tone: 'busy' | 'paused' | 'failed';
  spinner: boolean;
  /** Actions to offer on the take's row. */
  resume: boolean;
  keep: boolean;
  remove: boolean;
}

/** One take's line. `here`: this browser holds the take's local copy (crash journal); `running`: it is finishing here now. */
export function takeUploadLine(u: TakeUpload, here = false, running = false): UploadLine {
  if (u.state === 'uploading' || running) return { text: 'Uploading…', tone: 'busy', spinner: true, resume: false, keep: false, remove: false };
  if (u.state === 'stalled') {
    return { text: here ? 'Upload paused on this device' : 'Upload paused · open Cue on the device that recorded it', tone: 'paused', spinner: false, resume: here, keep: false, remove: false };
  }
  return { text: 'Upload didn’t finish', tone: 'failed', spinner: false, resume: here, keep: u.arrived, remove: true };
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('#', String(n)));

/** A group's summary ("2 uploads paused"), the worst state first; null when none of the takes is unfinished. */
export function groupUploadLine(states: Array<TakeUploadState | null | undefined>): { text: string; tone: UploadLine['tone']; spinner: boolean } | null {
  const failed = states.filter((s) => s === 'abandoned').length;
  const paused = states.filter((s) => s === 'stalled').length;
  const busy = states.filter((s) => s === 'uploading').length;
  if (failed) return { text: plural(failed, '1 upload didn’t finish', '# didn’t finish'), tone: 'failed', spinner: false };
  if (paused) return { text: plural(paused, '1 upload paused', '# uploads paused'), tone: 'paused', spinner: false };
  if (busy) return { text: plural(busy, 'Uploading 1 take…', 'Uploading # takes…'), tone: 'busy', spinner: true };
  return null;
}

/** The "Needs you" line for a take that did not finish uploading; null for one still moving. */
export function uploadNeed(u: TakeUpload, showName: string): { text: string; tone: 'red' | 'grey'; action: string } | null {
  if (u.state === 'stalled') return { text: `An upload in ${showName} is paused`, tone: 'grey', action: 'See' };
  if (u.state === 'abandoned') return { text: `An upload in ${showName} didn’t finish`, tone: 'red', action: 'Fix' };
  return null;
}

/**
 * How a finished take came out when a device left early (backend services/takeUploadState.ts takeSafety):
 * the backup copy filled the missing stretch, nothing could (an honest gap), or the device came back later.
 */
export interface TakeSafety { kind: 'backup' | 'missing' | 'upgraded'; sec: number }

const clock = (sec: number) => `${Math.floor(Math.max(0, Math.round(sec)) / 60)}:${String(Math.max(0, Math.round(sec)) % 60).padStart(2, '0')}`;

export function safetyLine(s: TakeSafety): { text: string; tone: 'safe' | 'failed' } {
  if (s.kind === 'backup') return { text: `Safe (backup quality for ${clock(s.sec)})`, tone: 'safe' };
  if (s.kind === 'upgraded') return { text: 'Safe · full quality arrived later', tone: 'safe' };
  return { text: s.sec > 0 ? `Upload didn’t finish · ${s.sec} sec missing` : 'Upload didn’t finish', tone: 'failed' };
}

/**
 * What to do with this device's copy of a take, from the server (backend services/takeParts.ts deviceState):
 *   drop  the server holds every part from this recording ('complete'), or the take no longer exists ('gone',
 *         purged or deleted for good; only for a session take, whose take the server makes at its start)
 *   keep  in the Trash or approved: send nothing, but keep the copy (a restore or a reopen may still want it)
 *   send  anything else: never declared, or finished by the server without it ('auto', the upgrade)
 */
export type CopyAction = 'drop' | 'keep' | 'send';

export function copyAction(state: string | undefined, sessionTake: boolean): CopyAction {
  if (state === 'complete' || (state === 'gone' && sessionTake)) return 'drop';
  if (state === 'trashed' || state === 'approved') return 'keep';
  return 'send';
}

/** Needs-you keys that are an upload (see components/tape/home/data.ts): p- paused or unfinished take, e-m- gap, u- failed in flight. */
const UNFINISHED_KEY = /^(e-m-|u-)/;

/**
 * The page subtitle's upload part, counted from the Needs you list itself so the two can never disagree:
 * "2 uploads didn't finish, 1 paused". Null when no upload needs anything.
 */
export function uploadsSummary(needs: Array<{ key: string; tone: string }>): string | null {
  const unfinished = needs.filter((n) => UNFINISHED_KEY.test(n.key) || (n.key.startsWith('p-') && n.tone === 'red')).length;
  const paused = needs.filter((n) => n.key.startsWith('p-') && n.tone !== 'red').length;
  const bits: string[] = [];
  if (unfinished) bits.push(`${unfinished === 1 ? '1 upload' : `${unfinished} uploads`} didn’t finish`);
  if (paused) bits.push(unfinished ? `${paused} paused` : `${paused === 1 ? '1 upload' : `${paused} uploads`} paused`);
  return bits.length ? bits.join(', ') : null;
}

/**
 * In-flight rows (per person, from /api/upload/in-flight) for takes the call sheet already shows as paused or
 * unfinished are left out: the take's own line says it, so the page never says one stuck take twice. A take
 * still uploading keeps its row (that row is the per-person progress).
 */
export function inFlightNotOnTakes<T extends { takeKey: string }>(rows: T[], takes: Array<{ upload?: TakeUpload }>): T[] {
  const said = new Set(takes.filter((t) => t.upload && t.upload.state !== 'uploading' && t.upload.clientId).map((t) => t.upload!.clientId));
  return rows.filter((r) => !said.has(r.takeKey.split(':')[0]));
}
