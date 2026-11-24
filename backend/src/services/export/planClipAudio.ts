import { editedLength } from '../../utils/clipTime';
import { TAKE_SOUND, type EditDoc, type EditSound } from '../../utils/editSchema';
import { clipKeys, gainPoints, rowKeys, rowPoints, type GainPiece, type GainPoint } from '../../utils/clipGain';
import type { SliceCut } from './planAudio';
import { FPS, SAMPLE_RATE, sourceAt, type PlanSource } from './planTimeline';

/**
 * The per-clip sound of an export, planned. Pure, no I/O (checked by
 * __checks__/export-clip-audio.check.ts).
 *
 * Clip volume and fades are one level curve over the edit (utils/clipGain.ts, the preview's own
 * rule word for word) that every person's edited sound is multiplied by. The clips are placed on
 * the frame grid as the picture is (planTimeline.ts frameCuts), so a fade out reaches silence on
 * the very sample its cut is on.
 *
 * A detached clip sound (a sound with `src` TAKE_SOUND) is the source's own voices for a SOURCE
 * range, placed at `at`: for each person of that source it is sliced from their file like a clip
 * and shaped by its own volume and fades. Rows of one source that overlap go in separate layers
 * (one file per layer per person), so neither overwrites the other.
 */

/** Each clip where it plays, on the frame grid, with its sound settings. */
export function clipPieces(doc: Pick<EditDoc, 'clips'>, fps: number = FPS): GainPiece[] {
  let edited = 0;
  return doc.clips.map((c) => {
    const from = Math.round(edited * fps) / fps;
    edited += editedLength(c); // speed, reverse and freeze frames change how long a clip plays (utils/clipTime.ts)
    // Volume points are SOURCE seconds: placed on the edit from the clip's frame-aligned start (utils/clipGain.ts clipKeys).
    const keys = clipKeys(c, from);
    return { from, to: Math.round(edited * fps) / fps, ...(c.audio ? { audio: c.audio } : {}), ...(keys ? { keys } : {}) };
  });
}

/** The level curve every voice is multiplied by; empty when no clip changes its sound (then nothing is done). */
export const clipCurve = (doc: Pick<EditDoc, 'clips'>, fps: number = FPS): GainPoint[] => gainPoints(clipPieces(doc, fps));

/** One file's worth of detached sounds of one source: where each is read and placed, and their gain curve (seconds). */
export interface DetachedLayer { source: string; cuts: SliceCut[]; points: GainPoint[]; rows: string[] }

/** The detached clip sounds that are heard: placed before the end of the edit, with some volume. */
export function heardTakeSounds(doc: Pick<EditDoc, 'sounds'>, durationSec: number): EditSound[] {
  return doc.sounds.filter((s) => s.src === TAKE_SOUND && s.at < durationSec && s.volume > 0 && s.end > s.start);
}

/**
 * The layers of detached sounds to slice, per source (`sources` as planned, the take first). A row
 * is cut short at the end of the edit; rows of one source that overlap in the edit are put in
 * separate layers.
 */
export function detachedLayers(doc: Pick<EditDoc, 'sounds'>, sources: ReadonlyArray<PlanSource>, totalSamples: number): DetachedLayer[] {
  const out: DetachedLayer[] = [];
  const ends = new Map<DetachedLayer, number>();
  const rows = heardTakeSounds(doc, totalSamples / SAMPLE_RATE).sort((a, b) => a.at - b.at);
  for (const s of rows) {
    const src = sourceAt(sources, s.start);
    const destSample = Math.round(s.at * SAMPLE_RATE);
    const samples = Math.min(Math.round((s.end - s.start) * SAMPLE_RATE), totalSamples - destSample);
    if (samples <= 0) continue;
    let layer = out.find((l) => l.source === src.key && (ends.get(l) ?? 0) <= destSample);
    if (!layer) { layer = { source: src.key, cuts: [], points: [], rows: [] }; out.push(layer); }
    layer.cuts.push({ srcSample: Math.round((s.start - src.at) * SAMPLE_RATE), samples, destSample });
    const length = samples / SAMPLE_RATE;
    layer.points.push(...rowPoints(destSample / SAMPLE_RATE, length, s.volume, Math.min(s.fadeIn ?? 0, length), Math.min(s.fadeOut ?? 0, length), rowKeys(destSample / SAMPLE_RATE, s.start, s.keys)));
    layer.rows.push(s.id);
    ends.set(layer, destSample + samples);
  }
  return out;
}
