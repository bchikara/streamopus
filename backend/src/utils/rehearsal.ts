/**
 * Rehearsal: the crew and guests run the show privately before going live
 * (StreamYard's backstage run-through, Riverside's practice session, Zoom
 * Webinar's practice session). Scenes, graphics, media and the Show panel all
 * work as they would live, but nothing leaves the room: no stream, and no take
 * unless the host chose "Record this rehearsal", which saves a take named as
 * a rehearsal so it is never mistaken for the real show.
 *
 * The show's phase is a small state machine:
 *
 *   idle --start--> rehearsal --end--> idle
 *                    rehearsal --go live--> live (the rehearsal ends, the room stays)
 *   live --start--> refused (a running stream is already the real show)
 *
 * Pure so it is checkable without a database (__checks__/rehearsal.check.ts).
 */

export interface Rehearsal {
  on: boolean;
  /** Takes started during this rehearsal are kept, named as rehearsal takes. */
  record: boolean;
  /** When it started (ms), for the status line's clock. */
  since: number;
}

export type ShowPhase = 'idle' | 'rehearsal' | 'live';

export const OFF: Rehearsal = { on: false, record: false, since: 0 };

export const REHEARSAL_NOT_RECORDED = 'This rehearsal is not recorded. End it, or start a new one with Record this rehearsal on.';
export const LIVE_ALREADY = 'You are already live. A rehearsal happens before the stream starts.';
export const RECORDING_ALREADY = 'Stop the recording first. A rehearsal starts with nothing running.';

/** Reads whatever is stored on the session; anything malformed is "no rehearsal". */
export function readRehearsal(raw: unknown): Rehearsal {
  if (!raw || typeof raw !== 'object') return OFF;
  const r = raw as { on?: unknown; record?: unknown; since?: unknown };
  if (r.on !== true) return OFF;
  const since = r.since instanceof Date ? r.since.getTime() : typeof r.since === 'number' ? r.since : 0;
  return { on: true, record: r.record === true, since: Number.isFinite(since) ? since : 0 };
}

export function phaseOf(r: Rehearsal, live: boolean): ShowPhase {
  if (live) return 'live';
  return r.on ? 'rehearsal' : 'idle';
}

export type Verdict<T> = { ok: true; value: T } | { ok: false; message: string };

/** Start a rehearsal: only before the show is live and while no take is running. */
export function startRehearsal(i: { current: Rehearsal; live: boolean; recording: boolean; record: boolean; now: number }): Verdict<Rehearsal> {
  if (i.live) return { ok: false, message: LIVE_ALREADY };
  if (i.recording) return { ok: false, message: RECORDING_ALREADY };
  // Starting again while rehearsing keeps the clock and only changes the record choice.
  return { ok: true, value: { on: true, record: i.record, since: i.current.on ? i.current.since : i.now } };
}

/** End it (also what going live does). Always allowed; ending nothing changes nothing. */
export function endRehearsal(): Rehearsal {
  return OFF;
}

/** May a take start now? During a rehearsal only when it is being recorded. */
export function mayRecord(r: Rehearsal): Verdict<{ rehearsalTake: boolean }> {
  if (!r.on) return { ok: true, value: { rehearsalTake: false } };
  return r.record ? { ok: true, value: { rehearsalTake: true } } : { ok: false, message: REHEARSAL_NOT_RECORDED };
}

/**
 * What an egress (LiveKit sending the room out) may do in each phase.
 * - stream: a real stream. From a rehearsal this is "Go live": allowed, and the rehearsal ends.
 * - program: the server recording of the finished show; it follows the take rule (mayRecord).
 * - test: the private test stream only the host sees; nothing reaches viewers, so it is allowed.
 */
export type EgressKind = 'stream' | 'program' | 'test';
export type EgressVerdict = 'allow' | 'allow-and-end-rehearsal' | 'refuse';

export function egressVerdict(r: Rehearsal, kind: EgressKind): EgressVerdict {
  if (!r.on || kind === 'test') return 'allow';
  if (kind === 'stream') return 'allow-and-end-rehearsal';
  return r.record ? 'allow' : 'refuse';
}

const PREFIX = 'Rehearsal · ';

/** The name a rehearsal take gets in the Library. Never doubled. */
export function rehearsalTakeName(name: string): string {
  const clean = name.trim() || 'Recording';
  return clean.startsWith(PREFIX) ? clean : `${PREFIX}${clean}`.slice(0, 200);
}
