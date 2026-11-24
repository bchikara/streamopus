import type { EditDoc } from '../../utils/editSchema';
import { easeOf, punchAt, type EditZoom, type Picture } from '../../utils/picture';

/**
 * Picture settings and punch-ins in the export plan (planTimeline.ts). Pure.
 * - Each seat carries its person's camera or screen settings for the source it plays from
 *   (an added source's own settings when it has them, else the person's).
 * - Segments are split where a punch-in starts, finishes moving in, starts moving out and ends,
 *   so a punch-in that holds still is plain numbers and only the frames that move are
 *   evaluated one by one (pictureFilter.ts). Each tile is given the punch-in that applies to it.
 */

const FPS = 30;
const EPS = 0.0005;

/** The settings a person's picture is drawn with in a source (`src`: an added source's id, null for the edit's take). */
export function pictureFor(doc: EditDoc, personId: string, kind: 'camera' | 'screen', src: string | null): Picture | undefined {
  const p = doc.people[personId];
  if (!p) return undefined;
  const own = src ? p.bySource?.[src] : undefined;
  return own ? own[kind] : p[kind];
}

/** The SOURCE times where a punch-in changes how it moves. */
function marksOf(zooms: ReadonlyArray<EditZoom>): number[] {
  const out: number[] = [];
  for (const z of zooms) {
    const e = easeOf(z);
    out.push(z.start, z.end);
    if (e > 0) out.push(z.start + e, z.end - e);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

interface SegmentLike<T> { startFrame: number; frames: number; srcStart: number; tiles: T[] }
interface TileLike { personId: string; kind: string; punch?: EditZoom }

/** The punch-in for each tile over a stretch, chosen in its middle (the one pushed in furthest there). */
function withPunch<T extends TileLike>(tiles: T[], zooms: ReadonlyArray<EditZoom>, mid: number): T[] {
  return tiles.map((t) => {
    if (t.kind === 'voice') return t;
    const hit = punchAt(zooms, t.personId, mid);
    return hit ? { ...t, punch: hit.z } : t;
  });
}

/** Segments split at punch-in marks, each tile with its punch-in. Untouched when the edit has none. */
export function splitForPunches<T extends TileLike, S extends SegmentLike<T>>(doc: Pick<EditDoc, 'zooms'>, segments: S[], fps: number = FPS): S[] {
  const zooms = doc.zooms ?? [];
  if (zooms.length === 0) return segments;
  const marks = marksOf(zooms);
  return segments.flatMap((seg) => {
    const end = seg.srcStart + seg.frames / fps;
    const cuts = [0];
    for (const m of marks) {
      if (m <= seg.srcStart + EPS || m >= end - EPS) continue;
      const at = Math.min(seg.frames - 1, Math.max(1, Math.round((m - seg.srcStart) * fps)));
      if (at > cuts[cuts.length - 1]) cuts.push(at);
    }
    return cuts.map((at, i) => {
      const frames = (cuts[i + 1] ?? seg.frames) - at;
      const srcStart = seg.srcStart + at / fps;
      return { ...seg, startFrame: seg.startFrame + at, frames, srcStart, tiles: withPunch(seg.tiles, zooms, srcStart + frames / fps / 2) };
    });
  });
}
