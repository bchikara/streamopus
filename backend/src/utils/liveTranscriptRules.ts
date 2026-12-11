import { chunkWindow } from './meetingRules';
import { activeTakeMs, type PauseSpan } from './takePauses';

/**
 * The studio's live transcript, the pure parts (services/liveTranscript/ runs
 * them). Each person on stage sends short windows of their own mic while a
 * take records and the crew has the live transcript on; windows are placed on
 * the take's own clock (pauses cut out), so a line's time is where it sits in
 * the finished take and a highlight lands on the same moment in the editor.
 */

export type LiveVerdict = 'ok' | 'off' | 'not-recording' | 'paused' | 'meeting';

export interface LiveSessionFacts {
  kind?: string;
  liveTranscript?: boolean;
  recordingActive?: boolean;
  recordingStartTime?: Date | null;
  activeRecordingId?: string | null;
  recordingPausedAt?: Date | null;
}

/** Whether a window may be transcribed now. Meetings have their own transcript (services/meetingLive.ts). */
export function liveVerdict(s: LiveSessionFacts): LiveVerdict {
  if (s.kind === 'meeting') return 'meeting';
  if (!s.liveTranscript) return 'off';
  if (!s.recordingActive || !s.recordingStartTime || !s.activeRecordingId) return 'not-recording';
  if (s.recordingPausedAt) return 'paused';
  return 'ok';
}

/**
 * A window's place on the take's clock. The browser's own times are mapped to
 * the server's at receipt (meetingRules chunkWindow), then the stretch before
 * the take started and the pauses are taken out. Null for nonsense timings or
 * a window that ended before the take began.
 */
export function takeWindow(
  q: { start: number; dur: number; sent: number },
  serverNow: number,
  takeStart: number,
  pauses: ReadonlyArray<PauseSpan>,
): { startMs: number; durationMs: number } | null {
  const abs = chunkWindow(q, serverNow, 0);
  if (!abs) return null;
  if (abs.startMs + abs.durationMs <= takeStart) return null;
  return { startMs: Math.round(activeTakeMs(takeStart, Math.max(takeStart, abs.startMs), pauses)), durationMs: abs.durationMs };
}

/**
 * Who may send audio to the take: the host, or someone on stage (not only
 * asking to come on) who was not removed. Everyone else (backstage, the
 * crew off stage, a removed person) is refused before anything is heard.
 */
export function maySendAudio(s: { userId?: unknown; stage?: ReadonlyArray<unknown>; stageAsk?: ReadonlyArray<unknown>; removed?: ReadonlyArray<unknown> }, userId: string): boolean {
  const has = (list: ReadonlyArray<unknown> | undefined) => (list ?? []).some((x) => String(x) === userId);
  if (has(s.removed)) return false;
  if (String(s.userId) === userId) return true;
  return has(s.stage) && !has(s.stageAsk);
}

/** One speaker's stitch in one take of one session. JSON keeps any character a client-made take id holds apart. */
export const liveKey = (sessionId: string, takeId: string, userId: string): string => JSON.stringify([sessionId, takeId, userId]);

export function liveKeyParts(k: string): { sessionId: string; takeId: string; userId: string } | null {
  try {
    const v = JSON.parse(k) as unknown;
    if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === 'string')) return null;
    return { sessionId: v[0] as string, takeId: v[1] as string, userId: v[2] as string };
  } catch {
    return null;
  }
}

/** A highlight's mark sits at the line's end: a mark points at what was just said (services/clipMarkHints.ts). */
export function highlightAtMs(line: { startMs: number; endMs: number }): number {
  return Math.max(0, Math.round(Math.max(line.startMs, line.endMs)));
}

/** The mark's label: the line's words, cut on a word edge to the Marker's 120 characters. */
export function highlightLabel(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= 120) return clean;
  const cut = clean.slice(0, 118);
  const edge = cut.lastIndexOf(' ');
  return `${(edge > 60 ? cut.slice(0, edge) : cut).trimEnd()}…`;
}
