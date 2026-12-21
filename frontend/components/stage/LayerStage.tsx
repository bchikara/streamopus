'use client';

import { AlertView } from './AlertView';
import { PackFrame } from './PackFrame';
import { WebFrame } from './WebFrame';
import { useEffect, useRef } from 'react';
import { arrangePeople, MAX_TILES, type PeoplePreset, type Rect } from '@/lib/stage/peopleLayout';
import { WidgetView } from './WidgetView';
import { SlideshowView } from './Carousel';
import { useLayerMotion } from './useLayerMotion';
import { readTransition } from '@/lib/stage/carousel';
import { TilePhoto } from '@/components/studio/TilePhoto';
import { ChromaDefs, filterStyles } from './filters';
import { SeatDrag, type SeatControls } from './SeatDrag';
import { SyncedMedia } from './SyncedMedia';
import { CANVAS } from '@/lib/stage/vertical';
import { withoutShare } from '@/lib/stage/noShare';
import { DEFAULT_BRAND, brandColor, brandFont, brandLayer, type Brand } from '@/lib/stage/brand';
import { cropBox, placePeople, sourceKey, type Layer, type Scene, type StagePerson } from '@/lib/stage/scene';
import { isPlaceholderHandle } from '@/lib/stage/placeholderHandle';
import { layerKeys } from '@/lib/stage/layerKeys';

/**
 * Draws a scene's layers bottom to top, each with its own transform, crop,
 * opacity and corner radius (OBS-style; docs/setups/06). Used by the stream
 * renderer and the editor. In `edit` mode empty slots show what they are for
 * ("Host", "Screen share"); live, an empty slot is simply transparent.
 */

export type StageMode = 'live' | 'edit';

/**
 * A shape or colour block: filled, with an optional outline, in the shape
 * picked under Appearance (rectangle with its corner radius, rounded, pill,
 * circle, hexagon, diamond). Drawn as a vector so the outline stays whole.
 */
function ShapeFill({ layer }: { layer: Layer }) {
  const p = layer.props;
  const mask = (layer.filters ?? []).find((f) => f.type === 'mask' && f.on);
  const shape = mask && mask.type === 'mask' ? mask.shape : 'rect';
  const sw = Number(p.strokeWidth) || 0;
  const paint = { fill: String(p.color), stroke: sw ? String(p.stroke ?? '#000') : 'none', strokeWidth: `${(sw * 2) / 19.2}cqw`, vectorEffect: 'non-scaling-stroke' as const };
  // Corners in percent of the box (rounded and pill as CSS radius on an HTML box, which keeps them round at any size).
  if (shape === 'rect' || shape === 'rounded' || shape === 'pill') {
    const radius = shape === 'pill' ? '9999px' : shape === 'rounded' ? '12%' : `${layer.radius / 19.2}cqw`;
    return <div className="h-full w-full" style={{ background: paint.fill, borderRadius: radius, boxShadow: sw ? `inset 0 0 0 ${sw / 19.2}cqw ${paint.stroke}` : undefined }} />;
  }
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible" aria-hidden="true">
      <clipPath id={`shape-${layer.id}`}>
        {shape === 'circle' ? <ellipse cx="50" cy="50" rx="50" ry="50" /> : <polygon points={shape === 'hexagon' ? '25,0 75,0 100,50 75,100 25,100 0,50' : '50,0 100,50 50,100 0,50'} />}
      </clipPath>
      {shape === 'circle'
        ? <ellipse cx="50" cy="50" rx="50" ry="50" clipPath={`url(#shape-${layer.id})`} style={paint} />
        : <polygon points={shape === 'hexagon' ? '25,0 75,0 100,50 75,100 25,100 0,50' : '50,0 100,50 50,100 0,50'} clipPath={`url(#shape-${layer.id})`} style={paint} />}
    </svg>
  );
}

function Video({ stream, src, fit, position, loop = true, muted = true, volume = 1 }: { stream?: MediaStream | null; src?: string; fit: string; position?: string; loop?: boolean; muted?: boolean; volume?: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { const el = ref.current; if (el && stream && el.srcObject !== stream) el.srcObject = stream; }, [stream]);
  useEffect(() => { if (ref.current) ref.current.volume = Math.min(1, Math.max(0, volume)); }, [volume]);
  return <video ref={ref} src={src} autoPlay muted={muted} loop={loop} playsInline className="h-full w-full" style={{ objectFit: fit as 'cover', objectPosition: position }} />;
}

/**
 * A Sound file source: an audio element, so the studio plays it for the host
 * and the stream's page plays it into the stream, the same path as a video's
 * own sound. It starts when its scene comes on, like an OBS media source.
 */
function Sound({ src, loop, muted, volume }: { src: string; loop: boolean; muted: boolean; volume: number }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => { if (ref.current) ref.current.volume = Math.min(1, Math.max(0, volume)); }, [volume]);
  return <audio ref={ref} src={src} autoPlay loop={loop} muted={muted} />;
}

const SHARE_ORDINAL = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];
const Placeholder = ({ label }: { label: string }) => (
  <div className="grid h-full w-full place-items-center border-2 border-dashed border-white/40 bg-white/[0.06] text-white/80" style={{ fontSize: '1.2cqw' }}>{label}</div>
);

/**
 * Name tag in the brand's style (bar, pill, box or minimal) and body font.
 * `k` keeps the tag the same size in pixels on any canvas: 1 on 1920-wide, 1920/1080 on the 9:16 canvas.
 */
function NameTag({ name, brand, scale, k = 1 }: { name: string; brand: Brand; scale: number; k?: number }) {
  const c = brand.colors;
  const style = brand.nameTag;
  const look: Record<Brand['nameTag'], React.CSSProperties> = {
    bar: { background: 'rgba(11,10,10,0.72)', color: '#fff', borderRadius: `${0.5 * k}cqw` },
    pill: { background: c.accent, color: c.background, borderRadius: '99cqw', padding: `${0.35 * k}cqw ${1.1 * k}cqw` },
    box: { background: c.surface, color: c.text, borderRadius: `${0.15 * k}cqw`, borderBottom: `${0.25 * k}cqw solid ${c.accent}` },
    minimal: { background: 'transparent', color: '#fff', textShadow: '0 0.1cqw 0.4cqw rgba(0,0,0,0.8)' },
  };
  return (
    <span className="absolute flex items-center" style={{ left: '3%', bottom: '5%', gap: `${0.4 * k}cqw`, padding: `${0.35 * k}cqw ${0.8 * k}cqw`, fontSize: `${Math.min(1.6, Math.max(1.05, scale * 0.032)) * k}cqw`, fontWeight: 600, whiteSpace: 'nowrap', fontFamily: brandFont('@body', brand), ...look[style] }}>
      {style === 'bar' && <span style={{ width: `${0.3 * k}cqw`, alignSelf: 'stretch', background: c.accent, borderRadius: `${0.2 * k}cqw` }} />}{name}
    </span>
  );
}

/** A person's own framing (set in the studio) wins over the layer's: Fit shows the whole video, the focus moves the crop. */
function PersonView({ p, brand, nameTag, scale, fit = 'cover', k = 1, mirror = false }: { p: StagePerson; brand: Brand; nameTag: boolean; scale: number; fit?: string; k?: number; mirror?: boolean }) {
  // Mirror flips the video only, never the name tag. The person's own flip and the layer's Mirror cancel out.
  const flipped = Boolean(p.flip) !== mirror;
  const objectFit = p.fit === 'fit' ? 'contain' : p.fit === 'fill' ? 'cover' : fit;
  const accent = brand.colors.accent;
  // The brand's webcam frame: a border in its colour; the speaking ring sits inside it.
  const frame = brand.frame.border > 0 ? `inset 0 0 0 ${(brand.frame.border / 19.2) * k}cqw ${brandColor(brand.frame.color, brand)}` : '';
  const ring = p.speaking ? `inset 0 0 0 ${(0.25 + brand.frame.border / 19.2) * k}cqw ${accent}` : '';
  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: brand.colors.surface, boxShadow: [ring, frame].filter(Boolean).join(', ') || 'none' }}>
      {p.stream && p.cameraOn
        ? <div className="h-full w-full" style={{ transform: flipped ? 'scaleX(-1)' : undefined }}><Video stream={p.stream} fit={objectFit} position={`${flipped ? 100 - (p.fx ?? 50) : p.fx ?? 50}% ${p.fy ?? 50}%`} /></div>
        : <div className="grid h-full w-full place-items-center"><span data-testid="stage-avatar" className="grid aspect-square place-items-center overflow-hidden rounded-full font-semibold" style={{ width: `${scale * 0.22}cqw`, background: accent, color: brand.colors.background, fontSize: `${scale * 0.09}cqw`, fontFamily: brandFont('@heading', brand) }}><TilePhoto src={p.photo} fallback={p.name.charAt(0).toUpperCase()} /></span></div>}
      {nameTag && <NameTag name={p.name} brand={brand} scale={scale} k={k} />}
    </div>
  );
}

const BIND_LABEL = (bind: string) => (bind === 'host' ? 'Host' : bind === 'speaker' ? 'Active speaker' : bind.startsWith('guest-') ? `Guest ${bind.slice(6)}` : 'Person');

/** The video editor's additions to a layer (components/tape/edit/overlays): style on the layer's clipped box, content drawn instead of the layer's own. */
export interface LayerDecor { frame?: (l: Layer) => React.CSSProperties | undefined; content?: (l: Layer) => React.ReactNode | undefined }

interface Ctx {
  people: Map<string, StagePerson[]>; screen: MediaStream | null; screens?: MediaStream[]; mode: StageMode; accent: string; asset: (src: string) => string;
  /** The setup's brand kit: colour and font tokens, name tags, webcam frames. */
  brand: Brand;
  /** The host's own captured sources (webcams, screen/window), by layer id. */
  sources: Map<string, MediaStream>;
  /** Where each grid really sits once it has made room for overlays (canvas %). */
  gridBox: Map<string, Rect>;
  /** Other scenes a Scene source can show, and how deep we already are. */
  scenes: Scene[]; depth: number;
  people0: StagePerson[]; screen0: MediaStream | null; sources0: Map<string, MediaStream>;
  seats?: SeatControls;
  /** Canvas size in px (1920x1080 landscape, 1080x1920 portrait); layer positions are percent of it. */
  canvas: { w: number; h: number };
  /** The time widgets read, ms; the wall clock when not given. */
  clock?: number;
  /** Drawing the stream itself (egress): animations play in full even where the viewer's system asks for less motion. */
  output: boolean;
  /** The video editor only: what an edit adds to one layer (a shape mask on its box, a keyed video as its content). */
  decorate?: LayerDecor;
}

/**
 * Everyone on stage, placed by lib/stage/peopleLayout.ts: cameras crop to
 * fill, the arrangement gives the biggest faces, and past 12 people the rest
 * collapse into a "+N" tile. Name tags hide on tiles too small to read them.
 */
function PeopleGrid({ layer, box, ctx }: { layer: Layer; box: Rect; ctx: Ctx }) {
  const all = ctx.people.get(layer.id) ?? [];
  const p = layer.props;
  if (all.length === 0) return ctx.mode === 'edit' ? <Placeholder label="Everyone on stage" /> : null;
  const extra = all.length > MAX_TILES ? all.length - (MAX_TILES - 1) : 0;
  const list = extra ? all.slice(0, MAX_TILES - 1) : all;
  const edge = Boolean(p.edge);
  const px = { w: (box.w / 100) * ctx.canvas.w, h: (box.h / 100) * ctx.canvas.h };
  const speaking = list.findIndex((x) => x.speaking);
  const featured = speaking >= 0 ? speaking : Math.max(0, list.findIndex((x) => x.host));
  const rects = arrangePeople(list.length + (extra ? 1 : 0), px, { preset: (String(p.layout || 'auto')) as PeoplePreset, gap: edge ? 0 : 16, featured });
  // The grid's own frame follows the room it was given; tiles are placed inside it.
  const frame = { left: `${((box.x - layer.x) / layer.w) * 100}%`, top: `${((box.y - layer.y) / layer.h) * 100}%`, width: `${(box.w / layer.w) * 100}%`, height: `${(box.h / layer.h) * 100}%` };
  const radius = edge ? 0 : ctx.brand.frame.radius / 19.2;
  // Avatar and name tag follow each tile's 16:9-equivalent size in canvas % (a tile's height in % is the
  // width of a 16:9 box that tall), so a spotlit person is big and a small side tile stays tidy.
  const scaleOf = (r: Rect) => Math.min((box.w * r.w) / 100, (box.h * r.h) / 100);
  return (
    <div className="absolute" style={frame}>
      {list.map((person, i) => rects[i].w > 0 && (
        <div key={person.key} className="absolute overflow-hidden transition-all duration-300" style={{ left: `${rects[i].x}%`, top: `${rects[i].y}%`, width: `${rects[i].w}%`, height: `${rects[i].h}%`, borderRadius: `${radius}cqw` }}>
          <SeatDrag seat={person.key} controls={ctx.seats}>
            <PersonView p={person} brand={ctx.brand} nameTag={Boolean(p.nameTags) && (rects[i].h / 100) * px.h >= 200} scale={scaleOf(rects[i])} fit={p.fit === 'fit' ? 'contain' : 'cover'} k={CANVAS.landscape.w / ctx.canvas.w} mirror={Boolean(p.mirror)} />
          </SeatDrag>
        </div>
      ))}
      {extra > 0 && (
        <div className="absolute grid place-items-center font-semibold text-white" style={{ left: `${rects[list.length].x}%`, top: `${rects[list.length].y}%`, width: `${rects[list.length].w}%`, height: `${rects[list.length].h}%`, borderRadius: `${radius}cqw`, background: '#2B2E33', fontSize: '2.4cqw' }}>+{extra}</div>
      )}
    </div>
  );
}

/** Overlays that people should never sit under: text and Cue's widgets above the grid. */
const OVERLAY = (l: Layer) => l.visible && (l.type === 'text' || l.type === 'widget');

/**
 * Make room for overlays (StreamYard's "shift videos up", but for any layout):
 * a title, lower third or ticker drawn above the grid across a good part of
 * its width, in its top or bottom part, pushes the people away from it.
 */
export function roomForOverlays(scene: Scene, canvasH = CANVAS.landscape.h): Map<string, Rect> {
  const out = new Map<string, Rect>();
  scene.layers.forEach((g, gi) => {
    if (g.type !== 'grid' || !g.visible || g.props.avoid === false) return;
    let top = g.y, bottom = g.y + g.h;
    const gapY = (16 / canvasH) * 100;
    // Fired show graphics (lib/stage/show.ts) float over people for a few seconds; moving everyone for them would jolt the stream.
    for (const o of scene.layers.slice(gi + 1).filter((l) => OVERLAY(l) && !/^show-(lt|moment)-/.test(l.id))) {
      const across = Math.min(g.x + g.w, o.x + o.w) - Math.max(g.x, o.x);
      const down = Math.min(bottom, o.y + o.h) - Math.max(top, o.y);
      if (across < g.w * 0.3 || down <= 0) continue;
      if (o.y + o.h / 2 > top + (bottom - top) / 2) bottom = Math.min(bottom, o.y - gapY);
      else top = Math.max(top, o.y + o.h + gapY);
    }
    if (bottom - top < g.h * 0.4) { top = g.y; bottom = g.y + g.h; }
    out.set(g.id, { x: g.x, y: top, w: g.w, h: bottom - top });
  });
  return out;
}


/** The editor's typewriter entry (lib/edit/overlayMotion.ts): the first `shown` characters, the rest laid out but unseen so nothing moves. */
function Typed({ text, shown }: { text: string; shown: number }) {
  const chars = Array.from(text);
  return <span>{chars.slice(0, shown).join('')}<span style={{ visibility: 'hidden' }}>{chars.slice(shown).join('')}</span></span>;
}

function LayerContent({ layer: raw, ctx }: { layer: Layer; ctx: Ctx }) {
  const layer = brandLayer(raw, ctx.brand);
  const p = layer.props;
  switch (layer.type) {
    case 'color': return <ShapeFill layer={layer} />;
    // eslint-disable-next-line @next/next/no-img-element -- the renderer must draw the creator's exact file (also inside egress), not an optimised proxy
    case 'image': return p.src ? <img src={ctx.asset(String(p.src))} alt="" className="h-full w-full" style={{ objectFit: String(p.fit) as 'contain' }} /> : ctx.mode === 'edit' ? <Placeholder label={raw.props.src === '@logo' ? 'Brand logo: add one in the Brand tab' : 'Image: choose a file'} /> : null;
    case 'video': if (p.playback) return <SyncedMedia layer={layer} src={ctx.asset(String(p.src))} />;
      if (p.sound) return p.src && ctx.mode === 'live' ? <Sound src={ctx.asset(String(p.src))} loop={Boolean(p.loop)} muted={Boolean(p.muted) || Boolean(layer.muted)} volume={layer.volume ?? 1} /> : null;
      return p.src ? <Video src={ctx.asset(String(p.src))} fit={String(p.fit)} loop={Boolean(p.loop)} muted={Boolean(p.muted) || Boolean(layer.muted) || ctx.mode === 'edit'} volume={layer.volume ?? 1} /> : ctx.mode === 'edit' ? <Placeholder label="Video: choose a file" /> : null;
    // The packs' stand-in handle is never streamed (lib/stage/placeholderHandle.ts); the editor still shows it.
    case 'text': return ctx.mode !== 'edit' && isPlaceholderHandle(p.text) ? null : (
      <div className="flex h-full w-full items-center" style={{ background: String(p.background), color: String(p.color), fontSize: `${Number(p.size)}cqw`, fontWeight: Number(p.weight), fontFamily: brandFont(p.font, ctx.brand), justifyContent: p.align === 'center' ? 'center' : p.align === 'right' ? 'flex-end' : 'flex-start', textAlign: p.align as 'left', padding: '0 1cqw', lineHeight: 1.15 }}>{typeof p.reveal === 'number' ? <Typed text={String(p.text)} shown={p.reveal} /> : String(p.text)}</div>
    );
    case 'screen': {
      // `pick`: 0 is the first screen shared (as before); 1, 2... the second, third screen shared at once (live-multi-screenshare).
      const pick = Math.max(0, Math.round(Number(p.pick) || 0));
      const stream = pick ? ctx.screens?.[pick] ?? null : ctx.screen;
      return stream ? <div className="h-full w-full bg-black"><Video stream={stream} fit={String(p.fit)} /></div> : ctx.mode === 'edit' ? <Placeholder label={pick ? `${SHARE_ORDINAL[pick] ?? `Share ${pick + 1}`} shared screen` : 'Screen share'} /> : null;
    }
    case 'person': {
      const who = ctx.people.get(layer.id)?.[0];
      return who ? <PersonView p={who} brand={ctx.brand} nameTag={Boolean(p.nameTag)} scale={Math.min(layer.w, layer.h)} k={CANVAS.landscape.w / ctx.canvas.w} mirror={Boolean(p.mirror)} /> : ctx.mode === 'edit' ? <Placeholder label={BIND_LABEL(String(p.bind))} /> : null;
    }
    case 'camera': {
      const stream = ctx.sources.get(layer.id) ?? ctx.sources.get(sourceKey(layer) ?? '');
      if (stream) return <div className="h-full w-full" style={{ transform: p.mirror ? 'scaleX(-1)' : undefined }}><Video stream={stream} fit={String(p.fit)} /></div>;
      return ctx.mode === 'edit' ? <Placeholder label={`${layer.name}${p.device ? `: ${String(p.device)}` : ' (pick a camera or capture card)'}`} /> : null;
    }
    case 'display': {
      const stream = ctx.sources.get(layer.id) ?? ctx.sources.get(sourceKey(layer) ?? '');
      if (stream) return <div className="h-full w-full bg-black"><Video stream={stream} fit={String(p.fit)} /></div>;
      return ctx.mode === 'edit' ? <Placeholder label="Screen or window: you choose which when you go live" /> : null;
    }
    case 'audio': case 'desktop': return null; // heard, never drawn; they live in the mixer
    case 'slideshow': {
      const srcs = String(p.srcs).split('|').filter(Boolean);
      // On a timer it is a media carousel counted from when the layer came on (lib/stage/carousel.ts); `click`: the picture the host picked live.
      return srcs.length
        ? <SlideshowView srcs={srcs} seconds={Number(p.seconds)} fit={String(p.fit)} asset={ctx.asset} click={p.advance === 'click'} index={Number(p.index) || 0} transition={readTransition(p.transition)} epoch={typeof p.motionShownAt === 'number' ? p.motionShownAt : 0} />
        : ctx.mode === 'edit' ? <Placeholder label="Slideshow: add images or videos" /> : null;
    }
    case 'web': return <WebFrame layer={layer} edit={ctx.mode === 'edit'} placeholder={(label) => <Placeholder label={label} />} />;
    case 'scene': {
      const child = ctx.depth < 3 ? ctx.scenes.find((s) => s.id === String(p.sceneId)) : undefined;
      if (!child) return ctx.mode === 'edit' ? <Placeholder label={`${layer.name}: choose a scene to show`} /> : null;
      return (
        <div className="absolute inset-0 overflow-hidden" style={{ containerType: 'size' }}>
          <LayerStage scene={child} people={ctx.people0} screen={ctx.screen0} screens={ctx.screens} mode={ctx.mode} accent={ctx.accent} brand={ctx.brand} asset={ctx.asset} sources={ctx.sources0} scenes={ctx.scenes} depth={ctx.depth + 1} canvas={CANVAS.landscape} clock={ctx.clock} output={ctx.output} />
        </div>
      );
    }
    case 'widget': return <div className="h-full w-full" style={{ fontFamily: brandFont('@body', ctx.brand) }}><WidgetView layer={layer} edit={ctx.mode === 'edit'} now={ctx.clock} title={{ brand: ctx.brand, canvas: ctx.canvas, asset: ctx.asset }} /></div>;
    case 'alerts': return <AlertView layer={layer} edit={ctx.mode === 'edit'} output={Boolean(ctx.output)} asset={ctx.asset} />;
    case 'theme': return <PackFrame layer={layer} brand={ctx.brand} />;
    case 'grid': return <PeopleGrid layer={layer} box={ctx.gridBox.get(layer.id) ?? layer} ctx={ctx} />;
  }
}

function layerTransform(l: Layer, motion?: string): string | undefined {
  const t = [motion ?? '', l.rotation ? `rotate(${l.rotation}deg)` : '', l.flipH ? 'scaleX(-1)' : '', l.flipV ? 'scaleY(-1)' : ''].filter(Boolean).join(' ');
  return t || undefined;
}

/**
 * One layer in its box, with its in/out animation applied to the whole box
 * (lib/stage/motion.ts): opacity, a move or scale before its own rotation, a
 * wipe as a clip. A drop shadow must sit outside the clipped box, so it goes on an outer frame.
 */
function LayerFrame({ layer: raw, ctx }: { layer: Layer; ctx: Ctx }) {
  const { frame: m, layer, hidden } = useLayerMotion(raw, ctx.output);
  const fx = filterStyles(layer);
  const canvasW = ctx.canvas.w;
  return (
    <div data-layer={layer.id} data-motion={m ? (hidden ? 'hidden' : 'on') : undefined} className="absolute" style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.w}%`, height: `${layer.h}%`, transform: layerTransform(layer, m?.transform), opacity: layer.opacity * (m ? m.opacity : 1), filter: fx.frame.filter, clipPath: m?.clipPath, visibility: hidden ? 'hidden' : undefined }}>
      <ChromaDefs layer={layer} />
      {/* A shape layer draws its own outline; clipping it would slice the outline off. */}
      <div className="absolute inset-0 overflow-hidden" style={{ borderRadius: layer.type === 'color' ? undefined : `${layer.radius / (canvasW / 100)}cqw`, clipPath: layer.type === 'color' ? undefined : fx.frame.clipPath, ...ctx.decorate?.frame?.(layer) }}>
        <div className="absolute" style={{ ...cropBox(layer.crop), filter: fx.content.filter }}>{ctx.decorate?.content?.(layer) ?? <LayerContent layer={layer} ctx={ctx} />}</div>
      </div>
    </div>
  );
}

export function LayerStage({ scene: designed, people, screen, screens, mode, accent, brand, asset, sources = new Map(), scenes, depth = 0, seats, canvas = CANVAS.landscape, clock, output = false, fillEmptyScreen = true, decorate }: {
  scene: Scene; people: StagePerson[]; screen: MediaStream | null; screens?: MediaStream[]; mode: StageMode; accent: string; asset: (src: string) => string;
  sources?: Map<string, MediaStream>;
  /** Scenes a Scene source may show: the editor passes the whole setup, the stream gets them with the live scene. */
  scenes?: Scene[]; depth?: number;
  /** Studio preview only: drag people in the grid to swap seats, click one to frame them. */
  seats?: SeatControls;
  /** Canvas size in px; portrait for the 9:16 output. */
  canvas?: { w: number; h: number };
  /** Brand kit; without one the accent alone styles the default look. */
  brand?: Brand;
  /** The video editor only: the time widgets read (ms) instead of the wall clock. */
  clock?: number;
  /** The stream output (egress): ignore the viewer's reduced-motion setting. */
  output?: boolean;
  /** False over someone else's picture (the overlay link in OBS, the pack preview's sample game): an empty screen stays empty there. */
  fillEmptyScreen?: boolean;
  /** The video editor only: a mask on a layer's box, a keyed video (LayerDecor). */
  decorate?: LayerDecor;
}) {
  const kit = brand ?? { ...DEFAULT_BRAND, colors: { ...DEFAULT_BRAND.colors, accent } };
  // Live, a screen layer with nothing shared may hand its frame to the people (lib/stage/noShare.ts); the editor shows the design.
  const scene = mode === 'live' && fillEmptyScreen ? withoutShare(designed, (l) => Boolean(sources.get(l.id) ?? sources.get(sourceKey(l) ?? ''))) : designed;
  const ctx: Ctx = {
    people: placePeople(scene, people), screen, screens, mode, accent: kit.colors.accent, brand: kit, asset, sources, gridBox: roomForOverlays(scene, canvas.h), canvas,
    scenes: [...(scene.nested ?? []), ...(scenes ?? [])].filter((s) => s.id !== scene.id), depth, people0: people, screen0: screen, sources0: sources, seats, clock, output, decorate,
  };
  // Keyed by what each layer shows (lib/stage/layerKeys.ts): an edit or a cut to another scene keeps every camera, screen and page element.
  const drawn = scene.layers.filter((l) => l.visible);
  const keys = layerKeys(drawn, sourceKey);
  return (
    <>
      {drawn.map((layer, i) => <LayerFrame key={keys[i]} layer={layer} ctx={ctx} />)}
    </>
  );
}
