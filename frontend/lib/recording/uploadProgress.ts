/**
 * After a take, where this person's recording stands: still being recorded,
 * uploading (percent and time left), finishing on the server, saved ("Safe to
 * close"), or failed. One summary feeds every place that shows it (the top
 * status line, the backstage card, the end screen, the leave warning) and the
 * small report the host and producers see in the People panel.
 *
 * Pure: no browser, no React, so the rules have their own check
 * (lib/recording/__checks__/upload-progress.check.mjs).
 */

export type UploadPhase = 'none' | 'recording' | 'uploading' | 'finishing' | 'saved' | 'failed';

/** One recorded track's progress (RecordingOrchestrator PerStreamProgress, the fields used here). */
export interface UploadEntry {
  status: 'recording' | 'uploading' | 'completed' | 'failed';
  uploadedBytes: number;
  totalBytes: number;
  /** Bytes per second right now. */
  speed: number;
  truncated?: boolean;
  /** Waiting for the network (recording carries on). */
  offline?: boolean;
  /** Browser storage for the crash journal is nearly full. */
  storageLow?: boolean;
  /** The connection is slower than the recording (it finishes uploading after the take). */
  uploadBehind?: boolean;
  /** The camera was stepped down mid-take; the sentence to show. */
  qualityNote?: string;
}

export interface UploadSummary {
  phase: UploadPhase;
  /** 0..99 while uploading (100 only once saved); null when nothing to measure. */
  percent: number | null;
  secondsLeft: number | null;
  parts: number;
  saved: number;
  failed: number;
  /** Saved, but the camera or mic dropped mid-take so the end is missing. */
  truncated: number;
  /** Uploads are waiting for the network; nothing is lost, they go up when it is back. */
  offline: boolean;
  storageLow: boolean;
  /** Set only when true / present, so summaries without them read as before. */
  uploadBehind?: boolean;
  qualityNote?: string;
}

/** What each recorded person sends the host and producers (socket `upload:status`). */
export interface UploadReport {
  phase: UploadPhase;
  percent: number | null;
  secondsLeft: number | null;
  /** Their uploads are waiting for the network. */
  offline?: boolean;
}

export const NO_UPLOAD: UploadSummary = { phase: 'none', percent: null, secondsLeft: null, parts: 0, saved: 0, failed: 0, truncated: 0, offline: false, storageLow: false };

const PHASES: readonly UploadPhase[] = ['none', 'recording', 'uploading', 'finishing', 'saved', 'failed'];
/** A report older than this is from someone who left or lost their connection. */
export const UPLOAD_REPORT_FRESH_MS = 15_000;
const SPEED_WEIGHT = 0.3;

/** Upload speed swings chunk to chunk; a moving average keeps "about 2 min left" from jumping around. */
export function smoothSpeed(previous: number, next: number): number {
  if (next <= 0) return previous;
  if (previous <= 0) return next;
  return previous * (1 - SPEED_WEIGHT) + next * SPEED_WEIGHT;
}

export function summarizeUploads(entries: readonly UploadEntry[], speed?: number): UploadSummary {
  if (entries.length === 0) return NO_UPLOAD;
  let uploaded = 0;
  let total = 0;
  let rawSpeed = 0;
  const count = { recording: 0, uploading: 0, completed: 0, failed: 0, truncated: 0, offline: 0, storageLow: 0 };
  for (const e of entries) {
    count[e.status]++;
    if (e.truncated) count.truncated++;
    if (e.offline) count.offline++;
    if (e.storageLow) count.storageLow++;
    uploaded += e.uploadedBytes;
    total += e.totalBytes;
    rawSpeed += e.speed;
  }
  const note = entries.find((e) => e.qualityNote)?.qualityNote;
  const behind = entries.some((e) => e.status === 'recording' && e.uploadBehind);
  const base = {
    parts: entries.length, saved: count.completed, failed: count.failed, truncated: count.truncated, offline: count.offline > 0, storageLow: count.storageLow > 0,
    ...(behind ? { uploadBehind: true } : {}), ...(note ? { qualityNote: note } : {}),
  };
  if (count.recording > 0) return { ...base, phase: 'recording', percent: null, secondsLeft: null };
  if (count.uploading > 0) {
    const remaining = Math.max(0, total - uploaded);
    // Every byte is up but the server has not confirmed the take yet.
    if (total > 0 && remaining === 0) return { ...base, phase: 'finishing', percent: 99, secondsLeft: null };
    const bytesPerSecond = speed ?? rawSpeed;
    const percent = total > 0 ? Math.min(99, Math.floor((uploaded / total) * 100)) : 0;
    const secondsLeft = bytesPerSecond > 0 ? Math.ceil(remaining / bytesPerSecond) : null;
    return { ...base, phase: 'uploading', percent, secondsLeft };
  }
  if (count.failed > 0) return { ...base, phase: 'failed', percent: null, secondsLeft: null };
  return { ...base, phase: 'saved', percent: 100, secondsLeft: null };
}

/** Only "saved" means every part is on the server; a failed part is still recoverable from this browser. */
export function safeToClose(summary: Pick<UploadSummary, 'phase'>): boolean {
  return summary.phase === 'saved';
}

/** Something is still on its way: closing the tab now would lose it. */
export function uploadInFlight(summary: Pick<UploadSummary, 'phase'>): boolean {
  return summary.phase === 'uploading' || summary.phase === 'finishing';
}

export function formatTimeLeft(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  if (seconds < 10) return 'a few seconds left';
  if (seconds < 55) return `about ${Math.ceil(seconds / 5) * 5} sec left`;
  if (seconds < 3570) return `about ${Math.max(1, Math.round(seconds / 60))} min left`;
  const hours = Math.round(seconds / 360) / 10;
  return `about ${hours} hr left`;
}

/** Two summaries that read the same on screen: skip the re-render. */
export function sameUploadDisplay(a: UploadSummary, b: UploadSummary): boolean {
  return a.phase === b.phase && a.percent === b.percent && formatTimeLeft(a.secondsLeft) === formatTimeLeft(b.secondsLeft)
    && a.parts === b.parts && a.saved === b.saved && a.failed === b.failed && a.truncated === b.truncated
    && a.offline === b.offline && a.storageLow === b.storageLow
    && Boolean(a.uploadBehind) === Boolean(b.uploadBehind) && a.qualityNote === b.qualityNote;
}

export type SelfUploadTone = 'progress' | 'safe' | 'failed';
export interface SelfUploadLine { text: string; tone: SelfUploadTone }

export const OFFLINE_RECORDING_LINE = 'Offline · recording continues, will upload when you’re back';
export const OFFLINE_UPLOADING_LINE = 'Offline · your recording will upload when you’re back · keep this tab open';
export const UPLOAD_BEHIND_LINE = 'Your connection is slower than this recording · it keeps recording and finishes uploading after you stop';
export const STORAGE_LOW_LINE = 'This browser is almost out of space · recording continues, keep this tab open';

/**
 * The one line this person reads about their own recording. While recording
 * it is null unless something needs saying (the network is down, storage is
 * nearly full); never alarming, since nothing is lost.
 */
export function selfUploadLine(s: UploadSummary): SelfUploadLine | null {
  if (s.phase === 'recording') {
    if (s.offline) return { text: OFFLINE_RECORDING_LINE, tone: 'progress' };
    if (s.storageLow) return { text: STORAGE_LOW_LINE, tone: 'progress' };
    if (s.qualityNote) return { text: s.qualityNote, tone: 'progress' };
    if (s.uploadBehind) return { text: UPLOAD_BEHIND_LINE, tone: 'progress' };
    return null;
  }
  if ((s.phase === 'uploading' || s.phase === 'finishing') && s.offline) return { text: OFFLINE_UPLOADING_LINE, tone: 'progress' };
  if (s.phase === 'uploading') {
    const left = formatTimeLeft(s.secondsLeft);
    return { text: `Uploading your recording · ${s.percent ?? 0}%${left ? ` · ${left}` : ''} · keep this tab open`, tone: 'progress' };
  }
  if (s.phase === 'finishing') return { text: 'Finishing your recording · keep this tab open', tone: 'progress' };
  if (s.phase === 'saved') return { text: s.truncated > 0 ? 'Safe to close · saved, but cut short where your feed dropped' : 'Safe to close · your recording is saved', tone: 'safe' };
  if (s.phase === 'failed') return { text: 'Part of your recording did not upload. Keep this tab open.', tone: 'failed' };
  return null;
}

export function toReport(s: UploadSummary): UploadReport {
  return { phase: s.phase, percent: s.percent, secondsLeft: s.secondsLeft, ...(s.offline ? { offline: true } : {}) };
}

/** Narrow an incoming report (from the socket) or drop it. */
export function parseReport(value: unknown): UploadReport | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.phase !== 'string' || !PHASES.includes(v.phase as UploadPhase)) return null;
  const num = (n: unknown, max: number): number | null => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(max, n) : null);
  return { phase: v.phase as UploadPhase, percent: num(v.percent, 100), secondsLeft: num(v.secondsLeft, 86_400), ...(v.offline === true ? { offline: true } : {}) };
}

/** A person's state in the People panel: "Uploading 64%", "Saved". Null when they have nothing to report. */
export function personUploadLabel(r: UploadReport | null | undefined): { text: string; tone: SelfUploadTone } | null {
  if (!r) return null;
  if (r.offline && (r.phase === 'recording' || r.phase === 'uploading' || r.phase === 'finishing')) return { text: 'Offline · will upload later', tone: 'progress' };
  if (r.phase === 'uploading') return { text: `Uploading ${r.percent ?? 0}%`, tone: 'progress' };
  if (r.phase === 'finishing') return { text: 'Finishing upload', tone: 'progress' };
  if (r.phase === 'saved') return { text: 'Saved', tone: 'safe' };
  if (r.phase === 'failed') return { text: 'Upload failed', tone: 'failed' };
  return null;
}

export interface PersonUpload { name: string; report: UploadReport; at: number }

/** Names of people whose upload is still running, from reports recent enough to trust. */
export function stillUploading(people: readonly PersonUpload[], now: number): string[] {
  return people.filter((p) => now - p.at <= UPLOAD_REPORT_FRESH_MS && uploadInFlight(p.report)).map((p) => p.name);
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "Waiting for Sam's upload" over the People list. */
export function waitingLine(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  return names.length === 1 ? `Waiting for ${names[0]}’s upload` : `Waiting for uploads from ${joinNames(names)}`;
}

/** Added to the "End for everyone" question when someone's upload is still running. */
export function endSessionUploadWarning(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) {
    const n = names[0];
    return `${n}’s recording is still uploading. Ending now keeps what has arrived; ${n}’s browser keeps uploading.`;
  }
  return `${joinNames(names)} are still uploading their recordings. Ending now keeps what has arrived; their browsers keep uploading.`;
}

export interface LeaveWarningInput {
  role: 'host' | 'guest' | 'producer';
  /** This person's own recorder is running. */
  recording: boolean;
  upload: Pick<UploadSummary, 'phase'>;
  /** Anyone else is in the room. */
  othersHere: boolean;
}

/** The closing-the-tab question (beforeunload). Same words as the status line: uploading means keep the tab open. */
export function leaveWarning(i: LeaveWarningInput): string | null {
  if (uploadInFlight(i.upload)) return 'Your recording is still uploading. Keep this tab open until it says Safe to close.';
  if (i.recording && i.role === 'guest') return 'You are being recorded. Leaving now stops your recording.';
  if (i.role === 'guest' || !i.othersHere) return i.recording ? 'You are recording. Leaving now stops your recording.' : null;
  return i.role === 'host'
    ? 'Leave the studio? A producer keeps the show running; with no producer here it ends if you are not back in a few minutes.'
    : 'Leave the studio? The show goes on without you.';
}
