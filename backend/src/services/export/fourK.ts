import type { EditDoc } from '../../utils/editSchema';
import type { MediaRef } from '../editSource';
import { frameCuts, type PlanSource } from './planTimeline';

/**
 * When an export may be 2160p (4K). Pure (checked by __checks__/export-4k.check.ts).
 *
 * Every picture the edit places must be 1440p or sharper (its short side, so a 1080 x 1920 phone
 * video counts as 1080p): upscaling one 1080p camera to 4K gives a soft file four times the size,
 * which is why Riverside and Descript tie 4K to the source. Only sources the edit plays count, and
 * only people shown (hidden people are not on the canvas). A picture whose size is not known yet
 * holds 4K back; trackSizes.ts reads sizes from the files and keeps them on the Track first.
 */

export const FOUR_K_MIN = 1440;

export type FourK = { ok: true } | { ok: false; why: string };
/** A picture the edit shows, with who it belongs to, for the reason. */
export interface PlacedPicture { media: Pick<MediaRef, 'trackId' | 'width' | 'height'>; label: string }

const shortSide = (m: Pick<MediaRef, 'width' | 'height'>): number => Math.min(m.width ?? 0, m.height ?? 0);
const known = (m: Pick<MediaRef, 'width' | 'height'>): boolean => Boolean(m.width && m.height);
/** "1080p" from the short side. */
export const sizeName = (m: Pick<MediaRef, 'width' | 'height'>): string => `${shortSide(m)}p`;

/** Every picture placed in the edit: cameras (and other angles) and screens of people shown, and pictures added as sources. */
export function placedPictures(sources: ReadonlyArray<PlanSource>, doc: EditDoc): PlacedPicture[] {
  const playing = new Set(frameCuts(doc, sources as PlanSource[]).map((c) => c.source));
  const many = playing.size > 1;
  const out: PlacedPicture[] = [];
  for (const src of sources) {
    if (!playing.has(src.key)) continue;
    const from = many && src.title ? ` in "${src.title}"` : '';
    if (src.still) { out.push({ media: src.still, label: `The picture${from}` }); continue; }
    for (const p of src.people) {
      if (doc.people[p.id]?.hidden === true) continue;
      if (p.video) out.push({ media: p.video, label: `${p.name}'s camera${from}` });
      (p.angles ?? []).forEach((a, i) => out.push({ media: a, label: `${p.name}'s camera ${i + 2}${from}` }));
      if (p.screen) out.push({ media: p.screen, label: `${p.name}'s shared screen${from}` });
    }
  }
  return out;
}

/** 4K, or the one picture that holds it back, said calmly. */
export function fourKGate(sources: ReadonlyArray<PlanSource>, doc: EditDoc): FourK {
  const pictures = placedPictures(sources, doc);
  if (pictures.length === 0) return { ok: false, why: 'This edit has no picture, so there is nothing to make in 4K.' };
  const unknown = pictures.find((p) => !known(p.media));
  if (unknown) return { ok: false, why: `4K is not offered: the size of ${unknown.label.replace(/^The /, 'the ')} could not be read. 1080p is the sharpest for now.` };
  const soft = pictures.filter((p) => shortSide(p.media) < FOUR_K_MIN).sort((a, b) => shortSide(a.media) - shortSide(b.media))[0];
  if (soft) return { ok: false, why: `4K needs every picture at 1440p or sharper. ${soft.label} is ${sizeName(soft.media)}, so ${shortSide(soft.media) >= 1080 ? '1080p' : '720p'} is the sharpest this edit can be.` };
  return { ok: true };
}

/** Track ids of placed pictures whose size is not known (to read from the files). */
export const unsizedTracks = (sources: ReadonlyArray<PlanSource>, doc: EditDoc): string[] => [...new Set(placedPictures(sources, doc).filter((p) => !known(p.media)).map((p) => p.media.trackId))];
