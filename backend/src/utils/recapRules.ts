/**
 * The words behind the recap after a show (P1-1 post-show screen): where
 * each person's recording stands and where the clips stand, from what Cue
 * already keeps (the person's own upload reports, their uploaded pieces,
 * the assembled take, the transcript, the clip detector's queue and its
 * clips). Riverside's post-recording screen and Loom's after-recording page
 * both lead with "is it safe" and then "what is it making"; these rules
 * decide that from the data. Pure.
 */

export type UploadState = 'uploading' | 'finishing' | 'saved' | 'failed' | 'waiting' | 'not-recorded';

export interface LiveReport { phase: string; percent: number | null; secondsLeft: number | null; offline?: boolean; at: number }

export interface PersonEvidence {
  /** The last upload report from their own browser, if any. */
  live: LiveReport | null;
  /** Pieces of their take uploads: how many, how many complete. */
  pieces: { total: number; done: number; failed: number };
  /** Their part of each take: assembling / ready / error. */
  parts: Array<'assembling' | 'ready' | 'error'>;
}

export interface PersonUpload { state: UploadState; percent: number | null; secondsLeft: number | null; offline: boolean }

/** A browser report older than this is from someone who closed the tab or lost their connection. */
export const LIVE_FRESH_MS = 20_000;

export function personUpload(e: PersonEvidence, now: number): PersonUpload {
  const fresh = e.live && now - e.live.at <= LIVE_FRESH_MS ? e.live : null;
  const base = { percent: null, secondsLeft: null, offline: false };
  if (e.parts.includes('error') || (fresh?.phase === 'failed')) return { ...base, state: 'failed' };
  if (fresh && (fresh.phase === 'uploading' || fresh.phase === 'recording')) {
    return { state: 'uploading', percent: fresh.percent, secondsLeft: fresh.secondsLeft, offline: fresh.offline === true };
  }
  const piecesLeft = e.pieces.total - e.pieces.done - e.pieces.failed;
  if (piecesLeft > 0) {
    const percent = e.pieces.total ? Math.min(99, Math.floor((e.pieces.done / e.pieces.total) * 100)) : null;
    return { ...base, state: 'uploading', percent };
  }
  if (e.parts.includes('assembling') || fresh?.phase === 'finishing') return { ...base, state: 'finishing', percent: 100 };
  if (e.parts.length && e.parts.every((p) => p === 'ready')) return { ...base, state: 'saved', percent: 100 };
  if (fresh?.phase === 'saved') return { ...base, state: 'finishing', percent: 100 };
  if (e.pieces.total > 0) return { ...base, state: 'finishing', percent: 100 };
  return { ...base, state: 'not-recorded' };
}

export type ClipState = 'waiting-upload' | 'transcribing' | 'finding' | 'ready' | 'none-found' | 'not-started' | 'failed';

export interface TakeEvidence {
  status: 'processing' | 'ready' | 'error';
  transcriptStatus?: string;
  transcriptProgress?: number;
  clipJob: boolean;
  clips: number;
}

export interface TakeClips { state: ClipState; count: number; progress: number | null }

export function takeClips(t: TakeEvidence): TakeClips {
  if (t.clips > 0) return { state: 'ready', count: t.clips, progress: 100 };
  if (t.clipJob) return { state: 'finding', count: 0, progress: null };
  if (t.status === 'error' || t.transcriptStatus === 'error') return { state: 'failed', count: 0, progress: null };
  if (t.status === 'processing') return { state: 'waiting-upload', count: 0, progress: null };
  if (t.transcriptStatus === 'queued' || t.transcriptStatus === 'processing') {
    return { state: 'transcribing', count: 0, progress: typeof t.transcriptProgress === 'number' ? Math.max(0, Math.min(99, Math.round(t.transcriptProgress))) : null };
  }
  if (t.transcriptStatus === 'completed') return { state: 'none-found', count: 0, progress: null };
  return { state: 'not-started', count: 0, progress: null };
}

const ORDER: ClipState[] = ['failed', 'waiting-upload', 'transcribing', 'finding', 'not-started', 'none-found', 'ready'];

/** One line for the whole show: ready when any take has clips and none is still on its way; otherwise the earliest step still running. */
export function overallClips(takes: TakeClips[]): TakeClips {
  if (!takes.length) return { state: 'not-started', count: 0, progress: null };
  const count = takes.reduce((n, t) => n + t.count, 0);
  const running = takes.filter((t) => t.state === 'waiting-upload' || t.state === 'transcribing' || t.state === 'finding');
  if (running.length) {
    const first = [...running].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))[0];
    return { state: first.state, count, progress: first.progress };
  }
  if (count > 0) return { state: 'ready', count, progress: 100 };
  const worst = [...takes].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))[0];
  return { state: worst.state, count: 0, progress: null };
}

/** Length of the show: from going in to the end when both are known, else the takes' total. */
export function showLengthSec(startedAt: Date | undefined, endedAt: Date | undefined, takeSeconds: number[]): number {
  if (startedAt && endedAt && endedAt.getTime() > startedAt.getTime()) return Math.round((endedAt.getTime() - startedAt.getTime()) / 1000);
  return Math.round(takeSeconds.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0));
}
