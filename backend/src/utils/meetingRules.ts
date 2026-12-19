/**
 * Who may be transcribed in a meeting, and when (pure; services/meetingLive.ts
 * applies them). The speaker of a chunk is always the signed-in person who
 * sent it, never a name in the request: each browser sends only its own mic.
 */

export interface MeetingGate {
  status: 'live' | 'ended';
  paused: boolean;
  pauses: ReadonlyArray<{ fromMs: number; toMs?: number }>;
  optedOut: ReadonlyArray<string>;
  /** False while the meeting is a plain call (mtg-plain-call): nobody is transcribed until the host turns notes on. Unset = on. */
  notesOn?: boolean;
}

export type ChunkVerdict = 'ok' | 'ended' | 'paused' | 'opted-out' | 'notes-off';

/** Whether a chunk from `userId` covering [startMs, endMs) may be transcribed. */
export function chunkVerdict(m: MeetingGate, userId: string, startMs: number, endMs: number): ChunkVerdict {
  if (m.status !== 'live') return 'ended';
  if (m.notesOn === false) return 'notes-off';
  if (m.optedOut.includes(userId)) return 'opted-out';
  if (m.paused) return 'paused';
  // Any part of it inside a pause (an upload that started before the host paused): none of it is used.
  const inPause = m.pauses.some((p) => startMs < (p.toMs ?? Infinity) && endMs > p.fromMs);
  return inPause ? 'paused' : 'ok';
}

/** Pause or resume at `atMs` (ms from the start). Pressing the same state again changes nothing. */
export function setPaused<T extends MeetingGate>(m: T, paused: boolean, atMs: number): T {
  if (m.paused === paused) return m;
  const pauses = paused
    ? [...m.pauses, { fromMs: atMs }]
    : m.pauses.map((p, i) => (i === m.pauses.length - 1 && p.toMs === undefined ? { ...p, toMs: Math.max(p.fromMs, atMs) } : p));
  return { ...m, paused, pauses };
}

/** A person turns their own transcription off (true) or back on. */
export function setOptOut(list: ReadonlyArray<string>, userId: string, optOut: boolean): string[] {
  const rest = list.filter((id) => id !== userId);
  return optOut ? [...rest, userId] : rest;
}

interface SessionPeople { userId: unknown; crew?: ReadonlyArray<{ userId: unknown; name: string }> }

/** The name a speaker's lines carry: their seat name in this session; the host's account name. */
export function speakerName(session: SessionPeople, hostName: string, userId: string): string {
  if (String(session.userId) === userId) return hostName || 'Host';
  return session.crew?.find((c) => String(c.userId) === userId)?.name || 'Guest';
}

export const CHUNK_MIN_MS = 500;
export const CHUNK_MAX_MS = 15_000;

/**
 * A chunk's place in meeting time. The browser says when it started on its own
 * clock and when it sent; the gap to the server's clock is taken at receipt,
 * so a client clock that is minutes off still lines up with everyone else.
 */
export function chunkWindow(q: { start: number; dur: number; sent: number }, serverNow: number, meetingStart: number): { startMs: number; durationMs: number } | null {
  if (![q.start, q.dur, q.sent].every(Number.isFinite)) return null;
  if (q.dur < CHUNK_MIN_MS || q.dur > CHUNK_MAX_MS || q.start > q.sent) return null;
  const skew = serverNow - q.sent;
  const startMs = Math.round(q.start + skew - meetingStart);
  if (startMs + q.dur < 0) return null;
  return { startMs: Math.max(0, startMs), durationMs: Math.round(q.dur) };
}

/**
 * How a meeting starts (mtg-plain-call): 'off' is a plain call (no transcript,
 * no assistant, no AI notice) until the host or a producer turns notes on;
 * 'on' transcribes from the start. Only these two words are accepted; anything
 * else in a new booking means the default, a plain call (owner decision 2026-12-18).
 */
export type MeetingNotesChoice = 'off' | 'on';
export const readNotesChoice = (v: unknown): MeetingNotesChoice => (v === 'on' ? 'on' : 'off');

/** Whether a session's meeting starts with notes on. Sessions from before the choice existed (unset) keep notes on. */
export const notesOnAtStart = (s: { meetingNotes?: string | null }): boolean => s.meetingNotes !== 'off';

/**
 * Whether the Library's Meetings list shows a meeting: one with notes always; a plain call only
 * when it was recorded (the recording is what it kept; Zoom and Teams list a call by its recording).
 * A plain call that kept nothing is not listed.
 */
export const listsMeeting = (m: { notesOn?: boolean }, recorded: boolean): boolean => m.notesOn !== false || recorded;
