import type { EditDoc } from '@/lib/edit/doc';
import { viewAt } from '@/lib/edit/picture';
import { pictureOf } from '@/lib/edit/pictureOps';
import type { PictureLook } from './PictureFrame';

/**
 * How a seat's picture is drawn at a source time: its settings for the source it plays from, and
 * its zoom and focus with any punch-in on top (lib/edit/picture.ts viewAt). Null for a seat with
 * no picture (a voice), so the tile stays plain. Anything that draws people's tiles (the preview,
 * a transition's two sides) uses this to draw them the same way.
 */
export function lookOf(doc: EditDoc, seat: { personId: string; kind: 'camera' | 'screen' | 'voice' }, src: string | null, at: number): PictureLook | null {
  if (seat.kind === 'voice') return null;
  const picture = pictureOf(doc, seat.personId, seat.kind, src);
  const v = viewAt(picture, doc.zooms, seat.personId, at);
  return { picture, zoom: v.zoom, fx: v.fx, fy: v.fy, personId: seat.personId, kind: seat.kind, src };
}
