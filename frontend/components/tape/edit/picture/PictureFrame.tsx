'use client';

import { memo, useCallback, useEffect, useRef, useState, type ReactNode, type PointerEvent } from 'react';
import { colorNeutral, framingNeutral, placement, type Picture, type Placement, type Size } from '@/lib/edit/picture';
import { filterSpec, type FilterSpec } from '@/lib/edit/pictureDisplay';
import { useVideoTurn } from '@/lib/edit/useVideoTurn';
import type { TurnPoints } from '@/lib/edit/videoTurn';
import { usePictureUi, type PictureTool } from './pictureUi';
import { colourAt, grab, tileToFrame } from './sample';
import { BackgroundLayer } from '../background/BackgroundLayer';
import { drawnByCompositor } from '../background/render';
import { maskStyle } from '@/lib/edit/maskImage';
import { MaskHandles } from '../mask/MaskHandles';

/**
 * A person's picture inside their preview tile, drawn with their colour and framing settings
 * (lib/edit/picture.ts) exactly as the export draws them (backend services/export/pictureFilter.ts):
 * the file's picture turned and flipped, cropped, scaled to fill (camera) or fit (screen) the tile,
 * zoomed, with the focus point kept in view; colour by an SVG filter (one table per channel and
 * one colour matrix, in sRGB) that is the export's lutrgb + colorchannelmixer. A camera's look (a 3D LUT,
 * lib/edit/looks.ts), a removed background, and any picture's grade or effects (lib/edit/grade.ts) are drawn
 * over the tile by BackgroundLayer (WebGL) instead.
 *
 * Direct manipulation on the tile, as in Riverside's editor (drag a speaker tile's picture to
 * reframe) and iMovie's white balance (click something white in the viewer): the picture inspector
 * (PicturePanel.tsx) sets a tool in pictureUi and the tile answers to it.
 *
 * With nothing set, the tile is exactly the plain one (the media fills the tile, object-fit).
 */

export interface PictureLook { picture?: Picture; zoom: number; fx: number; fy: number; personId: string; kind: 'camera' | 'screen'; src: string | null }

/** The file's picture size, read from the video element the player puts in `host` (it can arrive later). */
function useSourceSize(host: HTMLDivElement | null): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    if (!host) return;
    const read = () => { const v = host.querySelector('video'); if (v && v.videoWidth && v.videoHeight) setSize((s) => (s && s.w === v.videoWidth && s.h === v.videoHeight ? s : { w: v.videoWidth, h: v.videoHeight })); };
    read();
    host.addEventListener('loadedmetadata', read, true);
    host.addEventListener('resize', read, true);
    const mo = new MutationObserver(read);
    mo.observe(host, { childList: true });
    return () => { host.removeEventListener('loadedmetadata', read, true); host.removeEventListener('resize', read, true); mo.disconnect(); };
  }, [host]);
  return size;
}

/** The address the player's video element in `host` plays (it can arrive and change later). */
function useVideoSrc(host: HTMLDivElement | null): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!host) return;
    const read = () => setSrc(host.querySelector('video')?.currentSrc || null);
    read();
    host.addEventListener('loadedmetadata', read, true);
    const mo = new MutationObserver(read);
    mo.observe(host, { childList: true });
    return () => { host.removeEventListener('loadedmetadata', read, true); mo.disconnect(); };
  }, [host]);
  return src;
}

function useBoxSize(el: HTMLDivElement | null): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return size;
}

function SvgFilter({ id, spec }: { id: string; spec: FilterSpec }) {
  const m = spec.matrix;
  const row = (i: number) => `${m[i * 3].toFixed(6)} ${m[i * 3 + 1].toFixed(6)} ${m[i * 3 + 2].toFixed(6)} 0 0`;
  const t = (v: number[]) => v.map((x) => x.toFixed(5)).join(' ');
  return (
    <filter id={id} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
      <feComponentTransfer>
        <feFuncR type="table" tableValues={t(spec.first[0])} />
        <feFuncG type="table" tableValues={t(spec.first[1])} />
        <feFuncB type="table" tableValues={t(spec.first[2])} />
      </feComponentTransfer>
      <feColorMatrix type="matrix" values={`${row(0)} ${row(1)} ${row(2)} 0 0 0 1 0`} />
      {spec.last && (
        <feComponentTransfer>
          <feFuncR type="table" tableValues={t(spec.last)} />
          <feFuncG type="table" tableValues={t(spec.last)} />
          <feFuncB type="table" tableValues={t(spec.last)} />
        </feComponentTransfer>
      )}
    </filter>
  );
}

/**
 * The SVG filters for a picture's colour (lib/edit/pictureDisplay.ts): `id` for the tile (drawn by the page, after the
 * browser's own video curve, `turn`, lib/edit/videoTurn.ts) and `id-raw` for a canvas holding the file's own values
 * (draw.ts). Kept while the settings and the curve are (the preview re-renders every frame).
 */
const ColorDefs = memo(function ColorDefs({ id, picture, turn }: { id: string; picture: Picture; turn: TurnPoints }) {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden>
      <SvgFilter id={id} spec={filterSpec(picture, false, turn)} />
      <SvgFilter id={`${id}-raw`} spec={filterSpec(picture, true)} />
    </svg>
  );
});

/** Pointer handling for the active tool on this tile. */
function useToolPointer(tool: PictureTool | null, look: PictureLook, place: Placement | null, src: Size | null, host: HTMLDivElement | null) {
  const drag = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (!tool || tool.kind === 'mask' || !place || !src) return;
    e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;
    if (tool.kind === 'white' || tool.kind === 'key' || tool.kind === 'hue') {
      const v = host?.querySelector('video');
      const f = v ? grab(v, 640) : null;
      if (!f) return;
      const at = tileToFrame(place, look.picture, src, px, py);
      tool.onPick(colourAt(f, at.u, at.v));
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, fx: look.fx, fy: look.fy };
  };
  const move = (e: PointerEvent<HTMLDivElement>, done = false) => {
    const d = drag.current;
    if (!d || !tool || tool.kind === 'white' || tool.kind === 'key' || tool.kind === 'hue' || tool.kind === 'mask' || !place) return;
    // Dragging the picture right shows more of its left: the focus moves the other way, by the picture's own size.
    const fx = Math.min(1, Math.max(0, d.fx - (e.clientX - d.x) / place.width));
    const fy = Math.min(1, Math.max(0, d.fy - (e.clientY - d.y) / place.height));
    tool.onFocus(Math.round(fx * 1000) / 1000, Math.round(fy * 1000) / 1000, done);
    if (done) drag.current = null;
  };
  return { down, move };
}

export function PictureFrame({ look, children, hostRef }: { look: PictureLook | null; children?: ReactNode; hostRef: (el: HTMLDivElement | null) => void }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const ui = usePictureUi();
  // The curve of this tile's own source: H.264 and VP9 are turned on macOS, VP8 is not (lib/edit/videoTurn.ts).
  const { turn, kind: videoKind } = useVideoTurn(useVideoSrc(host));
  const tile = useBoxSize(box);
  const src = useSourceSize(host);
  const attach = useCallback((el: HTMLDivElement | null) => { setHost(el); hostRef(el); }, [hostRef]);
  const before = look !== null && ui.before === look.personId;
  const pic = before ? undefined : look?.picture;
  const zoom = before ? 1 : look?.zoom ?? 1;
  const framed = Boolean(look) && (!framingNeutral(pic) || zoom !== 1);
  const place = look && tile && src && tile.w > 0 ? placement(pic, src, tile, look.kind === 'screen' ? 'contain' : 'cover', zoom, { fx: before ? 0.5 : look.fx, fy: before ? 0.5 : look.fy }) : null;
  const tool = ui.tool && look && ui.tool.personId === look.personId && ui.tool.picture === look.kind && ui.tool.src === look.src ? ui.tool : null;
  const pointer = useToolPointer(tool, look ?? { zoom: 1, fx: 0.5, fy: 0.5, personId: '', kind: 'camera', src: null }, place, src, host);
  const filterId = look ? `pic-${look.src ?? 'take'}-${look.personId}-${look.kind}` : '';
  const colored = Boolean(pic && !colorNeutral(pic));
  const turned = pic?.rotate === 90 || pic?.rotate === 270;
  const outer = framed && place ? { left: place.left, top: place.top, width: place.width, height: place.height } : null;
  const inner = outer && turned ? { left: (outer.width - outer.height) / 2, top: (outer.height - outer.width) / 2, width: outer.height, height: outer.width } : { left: 0, top: 0, width: '100%', height: '100%' };
  const transform = pic && (pic.rotate || pic.flipH || pic.flipV) ? `scale(${pic.flipH ? -1 : 1}, ${pic.flipV ? -1 : 1}) rotate(${pic.rotate ?? 0}deg)` : undefined;
  // A shape mask (lib/edit/shapeMask.ts) covers the whole picture, background included (the export masks the
  // finished tile the same way); the tools sit beside the picture so the mask never hides them.
  return (
    <>
      <div ref={setBox} className="absolute inset-0 overflow-hidden" data-picture={framed || colored ? 'set' : undefined} data-masked={pic?.mask ? 'on' : undefined} data-video-kind={videoKind}
        style={maskStyle(pic?.mask, tile?.w ?? 0, tile?.h ?? 0)}>
        {colored && pic && <ColorDefs id={filterId} picture={pic} turn={turn.points} />}
        <div className="absolute" style={outer ?? { inset: 0 }}>
          <div className="absolute" style={{ ...inner, transform, filter: colored ? `url(#${filterId})` : undefined }}>
            <div ref={attach} className="absolute inset-0">{children}</div>
          </div>
        </div>
        {look && drawnByCompositor({ ...look, picture: pic }) && <BackgroundLayer look={{ ...look, picture: pic, zoom, fx: look.fx, fy: look.fy }} host={host} />}
      </div>
      {tool?.kind === 'mask' && look?.picture?.mask && <MaskHandles mask={look.picture.mask} onChange={tool.onChange} label={look.kind === 'screen' ? 'Screen' : 'Camera'} />}
      {tool && tool.kind !== 'mask' && (
        <div data-testid="picture-tool" data-tool={tool.kind} className={`absolute inset-0 z-[3] touch-none ${tool.kind === 'white' || tool.kind === 'key' || tool.kind === 'hue' ? 'cursor-crosshair' : 'cursor-move'} outline outline-2 -outline-offset-2 outline-[#C7F000]`}
          onPointerDown={pointer.down} onPointerMove={(e) => pointer.move(e)} onPointerUp={(e) => pointer.move(e, true)} onPointerCancel={(e) => pointer.move(e, true)} />
      )}
    </>
  );
}
