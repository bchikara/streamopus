'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { fontsHref, type Brand } from '@/lib/stage/brand';
import type { Layer, Scene } from '@/lib/stage/scene';
import type { EditFormat, EditOverlay } from '@/lib/edit/doc';
import type { Setup } from '@/components/tape/setups/api';
import { kitFrom, type EditorKit } from '@/components/tape/edit/overlays/kit';
import { OverlayLayer, drawn } from '@/components/tape/edit/overlays/OverlayStage';
import { frameOf, MotionBox } from '@/components/tape/edit/overlays/MotionBox';
import { keyedLayer } from '@/lib/edit/overlayKeys';
import { typed, type MotionFrame } from '@/lib/edit/overlayMotion';
import { masksPending } from '@/lib/edit/maskImage';
import { captionKeys, cuesOf, ExportCaptions, type CaptionPayload } from './captions';

/**
 * The export's overlay renderer: the page the export worker opens in a
 * headless browser (backend services/export/overlayBrowser.ts) to draw an
 * edit's added layers with the editor's own components, frame by frame, on a
 * transparent canvas the size of the export. The worker composes the
 * screenshots over the people with ffmpeg.
 *
 * It fetches nothing about the edit: the worker hands it the overlays, the
 * owner's setups and brand through `window.__cueExport.load`, and serves
 * every request the page makes itself, under the same URL rules as the scene
 * sanitizer. Opened by anyone else it is an empty transparent page.
 *
 * Time: `show` draws the overlays as they are on one frame (the preview's
 * clock rules: tenths for slideshows, countdowns, clocks and scenes; exact
 * ms for tickers). Videos arrive as still frames the worker decoded with
 * ffmpeg at the overlay's clock. Web pages and custom widgets run on a clock
 * the worker injects into their frames and moves one frame at a time
 * (backend services/export/timeShim.ts). Captions are drawn above the
 * overlays at the frame's edited time (captions.tsx). Entry and exit
 * animations are drawn by the preview's own MotionBox at the clock the worker
 * planned (`anim`), so they match the editor frame for frame.
 */

interface Payload { format: EditFormat; canvas: { w: number; h: number }; overlays: EditOverlay[]; setups: Setup[]; brands: Brand[]; captions?: CaptionPayload }
/** One overlay on the frame being drawn. `run` counts its appearances: a web page starts again each time, as in the preview. */
interface Item { id: string; run: number; tenths: number; clockMs: number; frameSrc?: string; /** Entry/exit animation clock: seconds shown and seconds seen in all (MotionBox.tsx). */ anim?: { at: number; total: number } }
interface ExportApi {
  load: (p: Payload) => void;
  /** `caption.at`: the frame's EDITED time (null: no caption); `fadeMs`: how far into the colour fade after its last change. */
  show: (items: Item[], caption?: { at: number; fadeMs: number } | null) => void;
  /** What the caption looks like on each frame from `from` (captions.tsx captionKeys). */
  captionKeys: (from: number, count: number) => string[];
  pending: () => string[];
  broken: () => string[];
}

const settled = new WeakSet<EventTarget>();
const failed = new Set<string>();
if (typeof document !== 'undefined') {
  document.addEventListener('load', (e) => { if (e.target) settled.add(e.target); }, true);
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t instanceof HTMLImageElement) { settled.add(t); failed.add(t.currentSrc || t.src); }
  }, true);
}

/** What is still loading: fonts, stylesheets, images and frames. Empty when the frame can be captured. */
function pending(): string[] {
  const out: string[] = [];
  const root = document.getElementById('export-canvas');
  if (!root) return ['page'];
  if (document.fonts.status !== 'loaded') out.push('fonts');
  if (masksPending() > 0) out.push('masks');
  for (const l of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))) if (!l.sheet && !settled.has(l)) out.push(`style ${l.href}`);
  for (const img of Array.from(root.querySelectorAll('img'))) if (!img.complete) out.push(`image ${img.src}`);
  for (const f of Array.from(root.querySelectorAll('iframe'))) if (!settled.has(f)) out.push(`frame ${f.title}`);
  return out;
}

/** Scenes as drawn at a moment: slideshows show the image that is due, and videos inside a scene are left out (the export reports them). */
const scenesAt = (scenes: Scene[], shown: number): Scene[] => scenes.map((s) => ({ ...s, layers: s.layers.filter((l) => l.type !== 'video').map((l) => drawn(l, shown)) }));

/** The layer as the export draws it: a video is the still frame the worker decoded for this moment. */
function layerOf(o: EditOverlay, item: Item): Layer {
  if (o.layer.type !== 'video') return o.layer;
  return { ...o.layer, type: 'image', props: { src: item.frameSrc ?? '', fit: o.layer.props.fit ?? 'cover' } };
}

/** Puts every CSS animation under an overlay at its clock (useOverlayClock.ts does this for tickers). Frames inside iframes keep their own time. */
function holdAnimations(items: Item[]): void {
  for (const item of items) {
    const frame = document.querySelector(`[data-export-item="${CSS.escape(item.id)}"]`);
    if (!frame) continue;
    for (const a of frame.getAnimations({ subtree: true })) { a.pause(); a.currentTime = item.clockMs; }
  }
}

/**
 * The app fades every colour change over 150 ms (app/globals.css), so in the preview a caption word takes a few
 * frames to turn to the highlight. Each fade on the caption is held at the point the worker asks for.
 */
function holdFades(fadeMs: number): void {
  const layer = document.querySelector('[data-export-captions]');
  if (!layer) return;
  for (const a of layer.getAnimations({ subtree: true })) { a.pause(); a.currentTime = fadeMs; }
}

/** An overlay in its animation box, at the clock the worker planned for this frame (the preview's MotionBox rule). */
function Moving({ o, item, format, children }: { o: EditOverlay; item: Item; format: EditFormat; children: (frame: MotionFrame | null) => ReactNode }) {
  const frame = item.anim ? frameOf(o, item.anim.at, item.anim.total, format) : null;
  return <MotionBox frame={frame}>{children(frame)}</MotionBox>;
}

function Canvas({ payload, kit, items, captionAt }: { payload: Payload; kit: EditorKit; items: Item[]; captionAt: number | null }) {
  const cues = useMemo(() => (payload.captions ? cuesOf(payload.captions, payload.format) : []), [payload]);
  const byId = new Map(payload.overlays.map((o) => [o.id, o]));
  const fonts = payload.overlays.map((o) => String(o.layer.props.font ?? '')).filter((f) => f && !f.startsWith('@'));
  return (
    <div id="export-canvas" className="relative overflow-hidden" style={{ width: payload.canvas.w, height: payload.canvas.h, containerType: 'inline-size' }}>
      <link rel="stylesheet" href={fontsHref(kit.brand, fonts)} />
      <div className="absolute inset-0">
        {items.map((item) => {
          const found = byId.get(item.id);
          if (!found) return null;
          // Keyframes place it at the planned clock (the preview's OverlayStage rule); its animation is drawn on top.
          const o = found.keys?.length ? { ...found, layer: keyedLayer(found, item.anim?.at ?? item.clockMs / 1000) } : found;
          return (
            <div key={`${item.id}:${item.run}`} data-export-item={item.id} className="absolute inset-0">
              <Moving o={o} item={item} format={payload.format}>{(frame) => <OverlayLayer layer={typed(layerOf(o, item), frame)} tenths={item.tenths} brand={kit.brand} scenes={scenesAt(kit.drawable, item.tenths / 10)} format={payload.format} mode="live" mask={o.mask} />}</Moving>
            </div>
          );
        })}
      </div>
      {payload.captions && <ExportCaptions captions={payload.captions} cues={cues} format={payload.format} brand={kit.brand} t={captionAt} />}
    </div>
  );
}

export default function ExportLayerPage() {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [kit, setKit] = useState<EditorKit | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [captionAt, setCaptionAt] = useState<number | null>(null);

  useEffect(() => {
    let loaded: Payload | null = null;
    let cues: ReturnType<typeof cuesOf> = [];
    const api: ExportApi = {
      load: (p) => {
        flushSync(() => { setPayload(p); setKit(kitFrom(p.setups, p.brands)); setItems([]); setCaptionAt(null); });
        loaded = p;
        cues = p.captions ? cuesOf(p.captions, p.format) : [];
      },
      show: (next, caption = null) => { flushSync(() => { setItems(next); setCaptionAt(caption ? caption.at : null); }); holdAnimations(next); holdFades(caption?.fadeMs ?? 0); },
      captionKeys: (from, count) => (loaded?.captions ? captionKeys(cues, loaded.captions.settings, from, count, loaded.captions.fps) : Array.from({ length: count }, () => '')),
      pending,
      broken: () => Array.from(failed),
    };
    (window as unknown as { __cueExport?: ExportApi }).__cueExport = api;
  }, []);

  return (
    <main style={{ position: 'fixed', inset: 0, background: 'transparent' }}>
      <style>{'nextjs-portal{display:none!important} html,body{background:transparent!important;margin:0;overflow:hidden}'}</style>
      {payload && kit && <Canvas payload={payload} kit={kit} items={items} captionAt={captionAt} />}
    </main>
  );
}
