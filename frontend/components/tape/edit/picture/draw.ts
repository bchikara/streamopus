import { colorNeutral, placement } from '@/lib/edit/picture';
import type { PictureLook } from './PictureFrame';
import { drawnByCompositor, renderLook } from '../background/render';

/**
 * Draws a person's picture into a 2D canvas tile the way their preview tile shows it (PictureFrame.tsx):
 * framing by the same `placement`, colour by the tile's filter for a canvas (`url(#id-raw)`: a canvas holds the file's
 * own values, lib/edit/pictureDisplay.ts; present while the person's tile is on the page). For anything that paints tiles itself, such as a transition's two sides
 * (preview/TransitionLayer.tsx); returns false when it could not (the caller draws the plain picture).
 */
export function drawLook(ctx: CanvasRenderingContext2D, el: HTMLVideoElement, look: PictureLook | null, x: number, y: number, w: number, h: number): boolean {
  if (!look || !el.videoWidth || !el.videoHeight) return false;
  // A removed background or a look (background/render.ts): drawn whole, colour included, at the tile's size.
  if (drawnByCompositor(look)) {
    const out = renderLook(el, look, Math.round(w), Math.round(h));
    if (out) { ctx.drawImage(out, x, y, w, h); return true; }
  }
  const p = look.picture;
  const place = placement(p, { w: el.videoWidth, h: el.videoHeight }, { w, h }, look.kind === 'screen' ? 'contain' : 'cover', look.zoom, { fx: look.fx, fy: look.fy });
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const id = `pic-${look.src ?? 'take'}-${look.personId}-${look.kind}`;
  if (p && !colorNeutral(p) && document.getElementById(`${id}-raw`)) ctx.filter = `url(#${id}-raw)`;
  // The rotated picture's box, then the file drawn turned and flipped about its centre.
  ctx.translate(x + place.left + place.width / 2, y + place.top + place.height / 2);
  ctx.scale(p?.flipH ? -1 : 1, p?.flipV ? -1 : 1);
  ctx.rotate(((p?.rotate ?? 0) * Math.PI) / 180);
  const turned = p?.rotate === 90 || p?.rotate === 270;
  const dw = turned ? place.height : place.width;
  const dh = turned ? place.width : place.height;
  ctx.drawImage(el, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
  return true;
}
