/**
 * What is recorded of each person (rec-selective-mixminus): the host can leave out someone's camera, screen
 * or microphone from the take's own tracks (Riverside's per-participant recording toggles, Zoom's
 * "record active speaker / shared screen" choices), and turn on a mix-minus for guests. Pure; checked by
 * utils/__checks__/record-selection.check.ts. Frontend twin: lib/recording/recordSelection.ts.
 *
 *  - Stored on Session.recordSkip as [{userId, sources}] (only people with something left out), set by the
 *    host with socket `record:select`, also during a take; stamped onto the take at its start and every change
 *    during it (Session.recordingTakes [{takeId, skip, changes}]). Take assembly keeps only what the stamp allows
 *    (streamPlan) and deletes the raw segments of anything left out; uploads are not checked.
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

/** A shared screen's stream: the first share, or an extra one (live-multi-screenshare: `screen2`, `screen3`). */
const isScreenStream = (stream: unknown): boolean => stream === 'screen' || stream === 'screen2' || stream === 'screen3';

/** Which source a take stream is (lib/recording/takeStreams.ts names), or null for one that is never left out (music). */
export function sourceOfStream(stream: unknown): RecordSource | null {
  if (stream === 'camera' || stream === 'phone') return 'camera';
  if (isScreenStream(stream)) return 'screen';
  if (stream === 'audio' || stream === 'wav') return 'mic';
  return null;
}

/** How many takes a session remembers with their selection. */
export const MAX_TAKE_STAMPS = 100;
/** At most this many changes stamped on one take. */
export const MAX_TAKE_CHANGES = 500;

/** A change of the selection during a take, on the take's clock (pauses left out, ms). */
export interface SelectionChange { atMs: number; userId: string; source: RecordSource; recorded: boolean }
/** A take's selection as the server stamped it: who and what was left out at its start, and every change during it. */
export interface TakeStamp { takeId?: string; skip?: unknown; changes?: unknown }
/** A stretch on the take's clock, seconds; the end is Infinity while it runs to the end of the take. */
export type Span = [number, number];

/** The remembered stamp of a take, or null. */
export function stampOf(history: readonly TakeStamp[] | null | undefined, takeId: unknown): TakeStamp | null {
  if (typeof takeId !== 'string' || !takeId) return null;
  return (history ?? []).find((t) => t.takeId === takeId) ?? null;
}

/** The stamped changes, cleaned and in time order; anything damaged is dropped. */
export function changesOf(raw: unknown): SelectionChange[] {
  if (!Array.isArray(raw)) return [];
  const out: SelectionChange[] = [];
  for (const r of raw.slice(0, MAX_TAKE_CHANGES)) {
    const c = (r ?? {}) as { atMs?: unknown; userId?: unknown; source?: unknown; recorded?: unknown };
    const userId = c.userId === undefined || c.userId === null ? '' : String(c.userId);
    if (typeof c.atMs !== 'number' || !Number.isFinite(c.atMs) || c.atMs < 0 || !validId(userId) || !isSource(c.source) || typeof c.recorded !== 'boolean') continue;
    out.push({ atMs: c.atMs, userId, source: c.source, recorded: c.recorded });
  }
  return out.sort((a, b) => a.atMs - b.atMs);
}

/** When this person's source was left out of the take: from the start if it was then, cut and let back in by the changes. */
export function leftOutSpans(stamp: TakeStamp | null, userId: string, source: RecordSource): Span[] {
  if (!stamp) return [];
  let out = (skipOf(stamp.skip)[userId] ?? []).includes(source);
  let from = 0;
  const spans: Span[] = [];
  for (const c of changesOf(stamp.changes)) {
    if (c.userId !== userId || c.source !== source) continue;
    const at = c.atMs / 1000;
    if (!c.recorded && !out) { out = true; from = at; } else if (c.recorded && out) { out = false; if (at > from) spans.push([from, at]); }
  }
  if (out) spans.push([from, Infinity]);
  return spans;
}

/** Spans joined where they touch or overlap, in order. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else out.push([s[0], s[1]]);
  }
  return out;
}

/** How one stream of one person is assembled, from the take's stamp only (never from what a browser sent or declared). */
export interface StreamPlan {
  /** Not assembled at all (the reason, for the log). */ skip: string | null;
  /** Keep no picture / no sound at all. */ dropVideo: boolean; dropAudio: boolean;
  /** Something of this stream was left out (its raw segments are deleted after assembly). */ leftOut: boolean;
}

const SOUND_ONLY = new Set(['audio', 'wav', 'music']);

/**
 * Selective recording is enforced here, at assembly (rec-selective-mixminus; it replaced five rounds of
 * upload-time checks): every take segment is accepted as before, and only what the take's stamp allows becomes a
 * track.
 *  - a camera (or the phone used as one) left out, at the start or at any moment of the take: no picture of it in
 *    the whole take; a screen left out: no screen at all (its sound is the screen);
 *  - a microphone left out at any moment: no sound in any stream of theirs for the whole take (mic, camera, phone, screen);
 *  - mic and lossless mic streams never keep a picture; music is the session owner's only and sound only;
 *  - nothing left at all: the stream is not assembled.
 */
export function streamPlan(p: { stamp: TakeStamp | null; userId: string; ownerId: string | null; stream: string }): StreamPlan {
  const none: StreamPlan = { skip: null, dropVideo: false, dropAudio: false, leftOut: false };
  if (p.stream === 'music') return p.userId === p.ownerId ? { ...none, dropVideo: true } : { ...none, skip: 'Only the host records music.', leftOut: true };
  // Every screen the person shares follows their screen choice, extra screens included.
  const screen = isScreenStream(p.stream);
  const picture = screen ? 'screen' : p.stream === 'camera' || p.stream === 'phone' ? 'camera' : null;
  const videoOff = picture ? leftOutSpans(p.stamp, p.userId, picture) : [];
  const mic = leftOutSpans(p.stamp, p.userId, 'mic');
  const soundOff = mergeSpans(screen ? [...videoOff, ...mic] : mic);
  const dropVideo = SOUND_ONLY.has(p.stream);
  // Left out at any moment = gone for the whole take (security review 2026-12-11): segment times come from the
  // browser, so a stretch cut by time could be dodged by shifting them. The host is told so in the studio.
  const leftOut = videoOff.length > 0 || soundOff.length > 0;
  const noPicture = dropVideo || videoOff.length > 0;
  const noSound = soundOff.length > 0;
  if (noPicture && noSound) return { ...none, skip: 'Left out of this take.', leftOut };
  return { skip: null, dropVideo: noPicture, dropAudio: noSound, leftOut };
}

/** True when the plan leaves anything out (the raw segments are then deleted after assembly). */
export const leavesOut = (plan: StreamPlan): boolean => plan.leftOut;

/**
 * People whose camera or microphone was left out at any time in the take: the server's backup copy (camera and
 * mic together) is never used for them, so it cannot bring back what was left out.
 */
export function backupExcluded(stamp: TakeStamp | null): Set<string> {
  if (!stamp) return new Set();
  const people = new Set([...Object.keys(skipOf(stamp.skip)), ...changesOf(stamp.changes).map((c) => c.userId)]);
  return new Set([...people].filter((id) => leftOutSpans(stamp, id, 'camera').length > 0 || leftOutSpans(stamp, id, 'mic').length > 0));
}

/** People left out of camera or mic at the take's start: no backup egress is started for them. */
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
