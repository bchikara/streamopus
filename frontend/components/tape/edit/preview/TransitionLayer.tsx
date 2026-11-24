'use client';

import { useEffect, useRef } from 'react';
import { clipLength, layoutAt, spans, type EditDoc, type Span } from '@/lib/edit/doc';
import { seatRects } from '@/lib/edit/layout';
import { showsBoth } from '@/lib/edit/transitions';
import type { SideView, TransitionView } from '@/lib/edit/player/transition';
import type { Editor } from '../editor';
import { seatsOf } from './seats';
import { shotIn, shownLayout } from '@/lib/edit/angles';
import { drawLook } from '../picture/draw';
import { lookOf } from '../picture/look';
import { drawStill } from '../images/StillTile';
import { stillImage, stillUrl } from '../images/imageUi';

/**
 * Draws a transition over the people while one plays (or the playhead rests in one), from the player's own
 * elements (lib/edit/player/transition.ts `view`), every frame. It draws what the export draws
 * (backend services/export/planChunks.ts transitionGraph) with the same numbers (lib/edit/transitions.ts):
 * each side is a whole canvas (background, then each tile: a camera fills its tile, a screen is shown whole on
 * the tile colour), then a dissolve lays B over A at `mix`, a push slides both left by `mix` of the width, a wipe
 * shows B from the right at `mix` of the width, and a dip covers the picture with black or white at 1 - `level`.
 * Outside a transition it is hidden and the tiles show as usual.
 */

const BACKGROUND = '#121316';
const TILE = '#2B2E33';

type Sources = Editor['sources'];

/**
 * One side drawn on its own canvas, the way the export draws a canvas: tiles in the layout of the moment it shows.
 * A picture (image clip, `span` the clip of this side) is drawn at its framing of the moment `t`.
 */
function drawSide(ctx: CanvasRenderingContext2D, side: SideView, doc: EditDoc, sources: Sources, span?: Span, t = 0): void {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, W, H);
  const here = sources.at(side.source);
  if (!here.source) return;
  const still = here.source.still;
  if (still) { if (span) drawStill(ctx, stillImage(stillUrl(still)), still, doc.format, span.clip.image, t - span.from, clipLength(span.clip)); return; }
  // Multicam: the camera each person is on at this side's moment, and a switch's camera alone (lib/edit/angles.ts).
  const shot = shotIn(here.source.people, doc, side.source);
  const seats = seatsOf(here.source, doc, here.id, shot);
  const rects = seatRects(seats, shownLayout(layoutAt(doc, side.source), shot), doc.format);
  const order = seats.map((s, i) => ({ s, r: rects[i] })).filter((x) => x.r && x.r.w > 0 && x.r.h > 0).sort((a, b) => (a.r.z ?? 0) - (b.r.z ?? 0));
  for (const { s, r } of order) {
    const x = (r.x / 100) * W; const y = (r.y / 100) * H; const w = (r.w / 100) * W; const h = (r.h / 100) * H;
    ctx.fillStyle = TILE;
    ctx.fillRect(x, y, w, h);
    const el = s.visual ? side.els.get(s.visual) : undefined;
    if (!(el instanceof HTMLVideoElement) || el.readyState < 2 || !el.videoWidth) continue;
    // Each person's colour and framing, as their tile shows it (picture/draw.ts); else the plain picture.
    if (drawLook(ctx, el, lookOf(doc, s, here.id, side.source), x, y, w, h)) continue;
    const vw = el.videoWidth; const vh = el.videoHeight;
    if (s.screen) {
      const k = Math.min(w / vw, h / vh);
      ctx.drawImage(el, x + (w - vw * k) / 2, y + (h - vh * k) / 2, vw * k, vh * k);
    } else {
      const k = Math.max(w / vw, h / vh);
      const sw = w / k; const sh = h / k;
      ctx.drawImage(el, (vw - sw) / 2, (vh - sh) / 2, sw, sh, x, y, w, h);
    }
  }
}

function compose(out: CanvasRenderingContext2D, v: TransitionView, a: HTMLCanvasElement, b: HTMLCanvasElement): void {
  const { width: W, height: H } = out.canvas;
  out.globalAlpha = 1;
  out.clearRect(0, 0, W, H);
  const kind = v.placed.kind;
  if (!showsBoth(kind)) {
    out.fillStyle = kind === 'white' ? '#FFFFFF' : '#000000';
    out.globalAlpha = 1 - v.level;
    out.fillRect(0, 0, W, H);
    out.globalAlpha = 1;
    return;
  }
  if (kind === 'push') {
    out.drawImage(a, -v.mix * W, 0);
    out.drawImage(b, (1 - v.mix) * W, 0);
    return;
  }
  out.drawImage(a, 0, 0);
  if (kind === 'wipe') {
    const x = Math.round((1 - v.mix) * W);
    out.drawImage(b, x, 0, W - x, H, x, 0, W - x, H);
    return;
  }
  out.globalAlpha = v.mix;
  out.drawImage(b, 0, 0);
  out.globalAlpha = 1;
}

export function TransitionLayer({ editor }: { editor: Editor }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(editor);
  live.current = editor;
  useEffect(() => {
    const a = document.createElement('canvas');
    const b = document.createElement('canvas');
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const el = canvas.current;
      const { player, store, sources } = live.current;
      const v = player.transitionView();
      if (!el) return;
      el.dataset.transition = v ? v.placed.kind : '';
      if (!v) { if (el.style.visibility !== 'hidden') el.style.visibility = 'hidden'; return; }
      const box = el.parentElement?.getBoundingClientRect();
      const W = Math.max(2, Math.round((box?.width ?? 2) * Math.min(2, window.devicePixelRatio || 1)));
      const H = Math.max(2, Math.round((box?.height ?? 2) * Math.min(2, window.devicePixelRatio || 1)));
      for (const c of [el, a, b]) if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      const out = el.getContext('2d');
      const ca = a.getContext('2d');
      const cb = b.getContext('2d');
      if (!out || !ca || !cb) return;
      if (showsBoth(v.placed.kind)) {
        const all = spans(store.doc);
        drawSide(ca, v.a, store.doc, sources, all[v.placed.index - 1], player.time);
        drawSide(cb, v.b, store.doc, sources, all[v.placed.index], player.time);
      }
      compose(out, v, a, b);
      el.style.visibility = 'visible';
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={canvas} data-testid="edit-transition-layer" aria-hidden className="pointer-events-none absolute inset-0 z-10 h-full w-full" style={{ visibility: 'hidden' }} />;
}
