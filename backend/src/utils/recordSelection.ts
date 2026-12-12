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

export interface TakeStamp { takeId?: string; skip?: unknown; /** When the take ended, ms (services/takeControl.ts endTakeOnSession). */ endedAt?: number; /** Who was on stage at its start or end (server side). */ people?: string[] }

/**
 * Two windows for someone left out of something (security review round 5):
 *  - a NEW segment of a take that ended may start only this long after it ended, from someone who took part in
 *    it, and only for a segment index not already in (a guest's last segment often starts uploading at Stop);
 *  - an upload that started in time may be resumed or finished for RESUME_WINDOW_MS (crash and offline
 *    recovery), but no new segment starts then.
 * The take's own selection still decides every source, at upload and at assembly.
 */
export const LATE_UPLOAD_GRACE_MS = 2 * 60_000;
export const RESUME_WINDOW_MS = 24 * 60 * 60_000;
/** An upload that started after the take ended (within the grace) may be resumed this long after the end, not a day. */
export const LATE_START_RESUME_MS = 30 * 60_000;
/** Answer of segmentRefusal: allowed only when this person took part in that take (on stage at its start or end, or an earlier take segment of theirs; controllers/multipartController.ts). */
export const NEEDS_ANCHOR = 'needs-anchor' as const;
const NOT_RUNNING = 'That take is not running in this session.';

/** The remembered stamp of a take, or null. */
export function stampOf(history: readonly TakeStamp[] | null | undefined, takeId: unknown): TakeStamp | null {
  if (typeof takeId !== 'string' || !takeId) return null;
  return (history ?? []).find((t) => t.takeId === takeId) ?? null;
}

export interface SegmentAsk {
  history: readonly TakeStamp[] | null | undefined; current: unknown; isHost: boolean; takeId: unknown; userId: string; stream: unknown;
  /** The running take's id, if one runs. */ activeTakeId?: string | null;
  now: number;
}

/** Left out of something now: in the current selection, or in the newest take's. */
export function leftOutNow(p: Pick<SegmentAsk, 'history' | 'current' | 'userId'>): boolean {
  const newest = (p.history ?? [])[(p.history ?? []).length - 1];
  return (skipOf(p.current)[p.userId] ?? []).length > 0 || (skipOf(newest?.skip)[p.userId] ?? []).length > 0;
}

/**
 * Why a take segment upload is refused, null when it may go, or NEEDS_ANCHOR when it may go only if this person
 * took part in that take (security review 2026-12-11, four rounds).
 *  - The host starts recording a moment before the server stamps the take and decides what is left out: their
 *    uploads meet only the source rule.
 *  - Someone left out of something now may upload only to the running take, or to a take that ended less than
 *    LATE_UPLOAD_GRACE_MS ago and that they took part in (NEEDS_ANCHOR: on stage at its start or end, or an
 *    earlier take segment of theirs), so a take they were not in, or a made-up one, can never carry what is
 *    left out now.
 *  - Anyone else: any take this session stamped (late uploads after an outage still land); never an unstamped one.
 * The take's own selection then decides the source (refusedStream).
 */
export function segmentRefusal(p: SegmentAsk): string | null | typeof NEEDS_ANCHOR {
  // The music bus is the host's alone (frontend lib/audio/musicBus.ts); nobody else may send a stream called music.
  if (p.stream === 'music' && !p.isHost) return 'Only the host records music.';
  const stamp = stampOf(p.history, p.takeId);
  if (p.isHost) return stamp ? refusedStream(stamp, p.takeId, p.userId, p.stream) : null;
  const strict = leftOutNow(p);
  // A take this session never stamped is refused for everyone but the host (round 4: an unstamped take id in
  // another session of the same show could reach the host's Recording).
  if (!stamp) return NOT_RUNNING;
  const source = refusedStream(stamp, p.takeId, p.userId, p.stream);
  if (source || !strict || (p.activeTakeId && p.activeTakeId === p.takeId)) return source;
  if (!stamp.endedAt || p.now - stamp.endedAt > LATE_UPLOAD_GRACE_MS) return NOT_RUNNING;
  return NEEDS_ANCHOR;
}

/** What take assembly does with one stream of one person (security review 2026-12-11, defence after the upload checks). */
export interface AssemblyRule { skip: string | null; dropVideo: boolean; dropAudio: boolean }

/**
 * The rule for assembling a stream, from the take's own stamp, never from what the browser declared:
 *  - a left-out source is not assembled at all, whatever reached storage;
 *  - music is only the session owner's (the host's music bus), and is sound only;
 *  - mic and lossless mic streams are sound only (a picture sent under them is never kept);
 *  - with the mic left out, a camera, phone or screen stream keeps its picture and drops its sound.
 */
export function assemblyRule(p: { stamp: TakeStamp | null; takeId: string; userId: string; ownerId: string | null; stream: string }): AssemblyRule {
  const skip = p.stamp ? refusedStream(p.stamp, p.takeId, p.userId, p.stream) : null;
  if (skip) return { skip, dropVideo: false, dropAudio: false };
  if (p.stream === 'music' && p.userId !== p.ownerId) return { skip: 'Only the host records music.', dropVideo: false, dropAudio: false };
  const soundOnly = p.stream === 'audio' || p.stream === 'wav' || p.stream === 'music';
  const micOut = (skipOf(p.stamp?.skip)[p.userId] ?? []).includes('mic');
  return { skip: null, dropVideo: soundOnly, dropAudio: !soundOnly && micOut };
}

/**
 * Why resuming an upload (a new part URL) of a take segment is refused, or null. Only for someone left out of
 * something in that take or now: an upload that started within the grace may run on for RESUME_WINDOW_MS after
 * the take ended; one that started later, or a resume after that, is refused.
 */
export function resumeRefusal(p: { stamp: TakeStamp | null; history?: readonly TakeStamp[] | null; current: unknown; isHost: boolean; userId: string; createdAt: number; now: number }): string | null {
  if (p.isHost || !p.stamp?.endedAt) return null;
  const leftOut = (skipOf(p.stamp.skip)[p.userId] ?? []).length > 0 || leftOutNow({ history: p.history, current: p.current, userId: p.userId });
  if (!leftOut) return null;
  if (p.createdAt > p.stamp.endedAt + LATE_UPLOAD_GRACE_MS) return NOT_RUNNING;
  // Started before the end: a day for crash and offline recovery; started in the grace after it: half an hour.
  const window = p.createdAt <= p.stamp.endedAt ? RESUME_WINDOW_MS : LATE_START_RESUME_MS;
  return p.now - p.stamp.endedAt > window ? 'This take ended too long ago to finish this upload.' : null;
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
