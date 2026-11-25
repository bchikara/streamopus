/**
 * Camera sync offsets (Sync by sound in the editor, or a nudge by hand): per camera file (its track
 * id), the seconds its picture plays later than it was recorded on the take's clock. So the file is
 * read at `source - slot - offset` (an earlier moment of the file when positive). Only pictures move;
 * the take's sound stays where it is. Absent, or no entry, means 0, so an old edit plays and hashes as
 * before. Mirrors frontend lib/edit/angleSync.ts.
 */

export const MAX_CAM_OFFSETS = 64;
/** The farthest a camera may be moved either way. */
export const MAX_CAM_OFFSET_SEC = 600;
const TRACK_ID = /^[0-9a-f]{24}$/i;

export type CamOffsets = Record<string, number>;

/** The offsets as stored: track ids only, held to the range, to the millisecond, zeros left out; undefined when none. */
export function sanitizeCamOffsets(raw: unknown): CamOffsets | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: CamOffsets = {};
  let n = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (n >= MAX_CAM_OFFSETS) break;
    if (!TRACK_ID.test(key) || typeof value !== 'number' || !Number.isFinite(value)) continue;
    const sec = Math.round(Math.min(MAX_CAM_OFFSET_SEC, Math.max(-MAX_CAM_OFFSET_SEC, value)) * 1000) / 1000;
    if (sec === 0) continue;
    out[key.toLowerCase()] = sec;
    n++;
  }
  return n ? out : undefined;
}

/** A camera file's offset, seconds (0 when it has none). */
export const camOffsetOf = (doc: { camOffsets?: CamOffsets }, trackId: string | undefined): number => (trackId ? doc.camOffsets?.[trackId] ?? 0 : 0);
