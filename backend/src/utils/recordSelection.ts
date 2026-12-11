/**
 * What is recorded of each person (rec-selective-mixminus): the host can leave out someone's camera, screen
 * or microphone from the take's own tracks (Riverside's per-participant recording toggles, Zoom's
 * "record active speaker / shared screen" choices), and turn on a mix-minus for guests. Pure; checked by
 * utils/__checks__/record-selection.check.ts. Frontend twin: lib/recording/recordSelection.ts.
 *
 *  - Stored on Session.recordSkip as [{userId, sources}] (only people with something left out), set by the
 *    host with socket `record:select`, never during a take; stamped onto the take at its start
 *    (Session.recordingSkip {takeId, skip}), which the upload of a take segment is checked against.
 *  - Everyone's stage state carries it; a guest's copy holds only their own entry, so each guest sees
 *    what is recorded about them.
 *  - The finished show (program recording) and the live stream show what is on stage: leaving out a camera
 *    here is about the person's own tracks, which the UI says.
 */

export const RECORD_SOURCES = ['camera', 'screen', 'mic'] as const;
export type RecordSource = (typeof RECORD_SOURCES)[number];
export type RecordSkip = Record<string, RecordSource[]>;
export interface StoredSkip { userId: string; sources: RecordSource[] }

const isSource = (v: unknown): v is RecordSource => typeof v === 'string' && (RECORD_SOURCES as readonly string[]).includes(v);
const validId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);
/** At most this many people with something left out (a session's crew is far smaller). */
export const MAX_SKIP_PEOPLE = 200;

/** The stored rows as a map; anything damaged is dropped, empty entries are left out. */
export function skipOf(rows: unknown): RecordSkip {
  const out: RecordSkip = {};
  if (!Array.isArray(rows)) return out;
  for (const r of rows.slice(0, MAX_SKIP_PEOPLE)) {
    const row = r as { userId?: unknown; sources?: unknown } | null;
    const id = row?.userId === undefined || row?.userId === null ? '' : String(row.userId);
    if (!validId(id) || !Array.isArray(row?.sources)) continue;
    const sources = RECORD_SOURCES.filter((s) => (row.sources as unknown[]).includes(s));
    if (sources.length) out[id] = sources;
  }
  return out;
}

export const rowsOf = (skip: RecordSkip): StoredSkip[] => Object.entries(skip).filter(([, s]) => s.length).map(([userId, sources]) => ({ userId, sources }));

export interface SelectChange { person: string; source: RecordSource; recorded: boolean }

/** A `record:select` body, or why not. */
export function readSelectChange(data: unknown): SelectChange | string {
  const d = (data ?? {}) as { person?: unknown; source?: unknown; recorded?: unknown };
  if (!validId(d.person)) return 'Choose who.';
  if (!isSource(d.source)) return 'Choose the camera, the screen or the microphone.';
  if (typeof d.recorded !== 'boolean') return 'Say whether it is recorded.';
  return { person: d.person, source: d.source, recorded: d.recorded };
}

export function applySelect(skip: RecordSkip, c: SelectChange): RecordSkip {
  const now = new Set(skip[c.person] ?? []);
  if (c.recorded) now.delete(c.source); else now.add(c.source);
  const next: RecordSkip = { ...skip };
  const sources = RECORD_SOURCES.filter((s) => now.has(s));
  if (sources.length) next[c.person] = sources; else delete next[c.person];
  return next;
}

/** A guest's copy: only what is left out of their own recording. */
export const skipFor = (skip: RecordSkip | undefined, me: string): RecordSkip => (skip?.[me]?.length ? { [me]: skip[me] } : {});

/** Which source a take stream is (lib/recording/takeStreams.ts names), or null for one that is never left out (music). */
export function sourceOfStream(stream: unknown): RecordSource | null {
  if (stream === 'camera' || stream === 'phone') return 'camera';
  if (stream === 'screen') return 'screen';
  if (stream === 'audio' || stream === 'wav') return 'mic';
  return null;
}

/** Why an upload of this stream for this take is refused (the host left it out), or null. */
export function refusedStream(stamped: { takeId?: string; skip?: unknown } | null | undefined, takeId: unknown, userId: string, stream: unknown): string | null {
  if (!stamped?.takeId || stamped.takeId !== takeId) return null;
  const source = sourceOfStream(stream);
  if (!source) return null;
  return (skipOf(stamped.skip)[userId] ?? []).includes(source) ? `The host chose not to record your ${source === 'mic' ? 'microphone' : source} in this take.` : null;
}

/** How many takes a session remembers with their selection (late uploads of older takes are still placed). */
export const MAX_TAKE_STAMPS = 100;

export interface TakeStamp { takeId?: string; skip?: unknown }

/** The remembered stamp of a take, or null. */
export function stampOf(history: readonly TakeStamp[] | null | undefined, takeId: unknown): TakeStamp | null {
  if (typeof takeId !== 'string' || !takeId) return null;
  return (history ?? []).find((t) => t.takeId === takeId) ?? null;
}

/**
 * Why a take segment upload is refused, or null (security review 2026-12-11). The take must be one this session
 * started (its id is in the history) for anyone but the host, once the session has a history or the person has
 * something left out: a made-up take id can never carry a left-out source past the check. The host starts
 * recording a moment before the server stamps the take, and decides what is left out, so their own uploads only
 * meet the source rule.
 */
export function segmentRefusal(p: { history: readonly TakeStamp[] | null | undefined; current: unknown; isHost: boolean; takeId: unknown; userId: string; stream: unknown }): string | null {
  const stamp = stampOf(p.history, p.takeId);
  if (!stamp) {
    if (p.isHost) return null;
    const leftOutNow = (skipOf(p.current)[p.userId] ?? []).length > 0;
    return (p.history ?? []).length > 0 || leftOutNow ? 'That take is not running in this session.' : null;
  }
  return refusedStream(stamp, p.takeId, p.userId, p.stream);
}

/** True when the host left this person's microphone out of this take: the sound of their camera is not kept. */
export function micLeftOut(history: readonly TakeStamp[] | null | undefined, takeId: string, userId: string): boolean {
  return (skipOf(stampOf(history, takeId)?.skip)[userId] ?? []).includes('mic');
}

/**
 * People the server's backup copy must not record in this take: its egress takes camera and microphone
 * together, so leaving out either of a person's leaves out their backup copy too.
 */
export function noBackupFor(stamped: { takeId?: string; skip?: unknown } | null | undefined, takeId: string): Set<string> {
  if (!stamped?.takeId || stamped.takeId !== takeId) return new Set();
  return new Set(Object.entries(skipOf(stamped.skip)).filter(([, s]) => s.includes('camera') || s.includes('mic')).map(([id]) => id));
}

/** The line a person sees about their own recording, e.g. "Recorded: your microphone. Not recorded: your camera and screen." */
export function recordedLine(skipped: readonly RecordSource[]): string {
  const word = (s: RecordSource) => (s === 'mic' ? 'microphone' : s);
  const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const kept = RECORD_SOURCES.filter((s) => !skipped.includes(s)).map(word);
  const out = RECORD_SOURCES.filter((s) => skipped.includes(s)).map(word);
  if (!out.length) return 'Your camera, screen and microphone are recorded.';
  if (!kept.length) return 'Nothing of yours is recorded in the take\'s own tracks.';
  return `Recorded: your ${list(kept)}. Not recorded: your ${list(out)}.`;
}
