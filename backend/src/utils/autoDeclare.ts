/**
 * A closed browser never leaves a take waiting (owner, 2026-12-18). When the person who recorded is gone (no socket
 * of theirs anywhere) and no part of theirs has landed for UPLOAD_GRACE_MS after the take stopped, the server
 * declares their part itself with what arrived: every finished segment is used, every other one is a lost stretch
 * the backup copy fills (services/backupCopy/, take assembly withBackup), or, with no backup, an honest gap. If the
 * device comes back later (frontend lib/recording/backgroundResume.ts), it sends only the parts the server lacks and
 * declares again; the part is assembled again from its own full recording ("upgraded").
 * Pure: services/autoDeclare.ts does the reads and writes. Check: utils/__checks__/auto-declare.check.ts.
 */
import { UPLOAD_STALL_MS, UPLOAD_WATCH_WINDOW_MS } from './uploadNotice';
import type { LostMap, LostSegment, TakeStream } from '../services/takeGaps';

/** Nothing has arrived this long, the take has stopped and the person is not connected: finish without them. */
export const UPLOAD_GRACE_MS = 2 * 60 * 1000;
/** Shortest stretch a lost segment is given when the take's end is not known. */
const MIN_LOST_MS = 1000;

export interface AutoDeclareInput {
  /** Latest part or upload activity of this person's take (ms). */
  lastActivityMs: number;
  now: number;
  /** The studio is still recording the take. */
  recording: boolean;
  /** The person (or the server) already declared their part. */
  declared: boolean;
  /** A socket of theirs is connected somewhere in Cue (a tab that may still be sending). */
  connected: boolean;
}

/**
 * Due when the take stopped, nobody declared, and either the person is gone and it has been quiet for the grace,
 * or it has been quiet for the stall time whatever the socket says (an open tab that sends nothing does not hold the take).
 */
export function autoDeclareDue(s: AutoDeclareInput): boolean {
  if (s.recording || s.declared) return false;
  const quiet = s.now - s.lastActivityMs;
  if (quiet > UPLOAD_WATCH_WINDOW_MS) return false;
  return quiet >= UPLOAD_STALL_MS || (!s.connected && quiet >= UPLOAD_GRACE_MS);
}

export interface SegmentRow { streamType: TakeStream; segmentIndex: number; segmentStartMs?: number; completed: boolean }

export interface DeclarePlan {
  /** Segments per stream, as the device would declare them. */
  streams: Partial<Record<TakeStream, number>>;
  /** Every segment that did not finish, with its stretch on the take's clock. */
  lost: LostMap;
  /** Seconds of the person's primary stream that are missing (filled from the backup, or a gap). */
  lostSec: number;
  /** Streams with at least one finished segment: the only ones assembly can build. */
  usable: TakeStream[];
}

/**
 * What to declare for a person from the segment records alone. A segment that did not finish is lost from its own
 * start to the next one's (or the take's end, `takeLengthMs`, when it is the last). Streams with nothing finished
 * are left out: there is nothing of theirs to stitch.
 */
export function planDeclare(rows: SegmentRow[], takeLengthMs: number | null): DeclarePlan {
  const plan: DeclarePlan = { streams: {}, lost: {}, lostSec: 0, usable: [] };
  const byStream = new Map<TakeStream, SegmentRow[]>();
  rows.forEach((r) => byStream.set(r.streamType, [...(byStream.get(r.streamType) ?? []), r]));
  let primaryLostMs = 0;
  for (const [stream, list] of byStream) {
    if (!list.some((r) => r.completed)) continue;
    const count = Math.max(...list.map((r) => r.segmentIndex)) + 1;
    const at = new Map(list.map((r) => [r.segmentIndex, r]));
    const lost: LostSegment[] = [];
    for (let i = 0; i < count; i++) {
      if (at.get(i)?.completed) continue;
      const startMs = at.get(i)?.segmentStartMs ?? at.get(i - 1)?.segmentStartMs ?? 0;
      const next = [...list].filter((r) => r.segmentIndex > i && r.segmentStartMs !== undefined).sort((a, b) => a.segmentIndex - b.segmentIndex)[0];
      const endMs = next?.segmentStartMs ?? takeLengthMs ?? startMs + MIN_LOST_MS;
      lost.push({ index: i, startMs, durationMs: Math.max(MIN_LOST_MS, endMs - startMs) });
    }
    plan.streams[stream] = count;
    if (lost.length) plan.lost[stream] = lost;
    plan.usable.push(stream);
    if (stream === 'camera' || (stream === 'audio' && !byStream.has('camera'))) primaryLostMs = lost.reduce((n, l) => n + l.durationMs, 0);
  }
  plan.lostSec = Math.round(primaryLostMs / 1000);
  return plan;
}

/** "0:42": minutes and seconds of a missing or backup stretch. */
export function clockOf(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
