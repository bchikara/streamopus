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

/** The line a person sees about their own recording (backend recordedLine, same words). */
export function recordedLine(skipped: readonly RecordSource[]): string {
  const kept = RECORD_SOURCES.filter((s) => !skipped.includes(s)).map((s) => SOURCE_WORD[s]);
  const out = RECORD_SOURCES.filter((s) => skipped.includes(s)).map((s) => SOURCE_WORD[s]);
  if (!out.length) return 'Your camera, screen and microphone are recorded.';
  if (!kept.length) return 'Nothing of yours is recorded in the take\'s own tracks.';
  return `Recorded: your ${list(kept)}. Not recorded: your ${list(out)}.`;
}

/** The host's summary of a person's row: "All recorded", or what is left out. */
export function rowSummary(skipped: readonly RecordSource[]): string {
  if (!skipped.length) return 'All recorded';
  return `Not recording ${list(RECORD_SOURCES.filter((s) => skipped.includes(s)).map((s) => SOURCE_WORD[s]))}`;
}
