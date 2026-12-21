/**
 * What is recorded of each person (rec-selective-mixminus), the frontend half of backend
 * utils/recordSelection.ts: the host leaves a camera, screen or microphone out of someone's own tracks
 * (also during a take, from that moment). Each recorder leaves out what was left out when its take started (a
 * courtesy that saves upload: the server enforces the selection at assembly, from the take's stamp), and each
 * guest sees one line about their own recording. Pure (lib/recording/__checks__/record-selection.check.mjs).
 */

export const RECORD_SOURCES = ['camera', 'screen', 'mic'] as const;
export type RecordSource = (typeof RECORD_SOURCES)[number];
export type RecordSkip = Record<string, RecordSource[]>;

const isSource = (v: unknown): v is RecordSource => typeof v === 'string' && (RECORD_SOURCES as readonly string[]).includes(v);

/** The stage state's `recordSkip`, cleaned (anything damaged is dropped). */
export function readSkip(raw: unknown): RecordSkip {
  const out: RecordSkip = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const sources = Array.isArray(v) ? RECORD_SOURCES.filter((s) => v.some((x) => isSource(x) && x === s)) : [];
    if (sources.length) out[id] = sources;
  }
  return out;
}

/** What is left out of one person's recording. */
export const skippedOf = (raw: unknown, userId: string | null | undefined): RecordSource[] => (userId ? readSkip(raw)[userId] ?? [] : []);

export const SOURCE_WORD: Record<RecordSource, string> = { camera: 'camera', screen: 'screen', mic: 'microphone' };

const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * The line a person sees about their own recording (backend recordedLine, same words). With `live` (what they
 * are sending now, liveSources) it names only those as recorded: no screen while nothing is shared.
 */
export function recordedLine(skipped: readonly RecordSource[], live: readonly RecordSource[] = RECORD_SOURCES): string {
  const kept = RECORD_SOURCES.filter((s) => live.includes(s) && !skipped.includes(s)).map((s) => SOURCE_WORD[s]);
  const out = RECORD_SOURCES.filter((s) => skipped.includes(s)).map((s) => SOURCE_WORD[s]);
  if (!out.length) return kept.length ? `Your ${list(kept)} ${kept.length > 1 ? 'are' : 'is'} recorded.` : 'Nothing of yours is being sent to record.';
  if (!kept.length) return 'Nothing of yours is recorded in the take\'s own tracks.';
  return `Recorded: your ${list(kept)}. Not recorded: your ${list(out)}.`;
}

/** Chip labels in sentence case, like the rest of the studio. */
export const SOURCE_LABEL: Record<RecordSource, string> = { camera: 'Camera', screen: 'Screen', mic: 'Microphone' };

/** What a person is sending right now, as the studio sees it (their own media, or LiveKit for someone else). */
export interface LiveMedia { cameraOn: boolean; sharing: boolean; hasMic: boolean }

/**
 * The sources that would really be recorded of a person right now, before the host's choice: a camera only
 * while it is on, a screen only while shared, a mic while its track exists (a muted mic is still recorded, as
 * silence: lib/recording/takeStreams.ts). Audio only records the mic and nothing else.
 */
export function liveSources(media: LiveMedia | null | undefined, audioOnly: boolean): RecordSource[] {
  if (!media) return [];
  const on: Record<RecordSource, boolean> = { camera: media.cameraOn && !audioOnly, screen: media.sharing && !audioOnly, mic: media.hasMic };
  return RECORD_SOURCES.filter((s) => on[s]);
}

const OFF_WORD: Partial<Record<RecordSource, string>> = { camera: 'Camera off', mic: 'No microphone' };

export interface RecordRow {
  /** Chips to show: what is live, plus anything left out so the host can take it back. */
  chips: RecordSource[];
  /** Honest words for what is not there ("Camera off"); a screen not shared is the normal case and not said. */
  off: string[];
  summary: string;
}

/** One person's row in "What's recorded": only what is really being sent, never every possible source. */
export function recordRow(live: readonly RecordSource[], skipped: readonly RecordSource[], audioOnly = false): RecordRow {
  const chips = RECORD_SOURCES.filter((s) => live.includes(s) || skipped.includes(s));
  const off = RECORD_SOURCES.filter((s) => !live.includes(s) && !(audioOnly && s === 'camera')).map((s) => OFF_WORD[s]).filter((w): w is string => Boolean(w));
  return { chips, off, summary: rowSummary(skipped, live) };
}

/** The host's summary of a person's row: "All recorded", what is left out, or that nothing is being sent. */
export function rowSummary(skipped: readonly RecordSource[], live: readonly RecordSource[] = RECORD_SOURCES): string {
  if (!live.length) return 'Nothing to record';
  if (!skipped.length) return 'All recorded';
  return `Not recording ${list(RECORD_SOURCES.filter((s) => skipped.includes(s)).map((s) => SOURCE_WORD[s]))}`;
}
