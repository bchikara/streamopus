'use client';

import { memo, useMemo, useRef } from 'react';
import { LayerStage, type LayerDecor, type StageMode } from '@/components/stage/LayerStage';
import type { ChromaKey } from '@/lib/edit/background';
import { maskStyle } from '@/lib/edit/maskImage';
import type { ShapeMask } from '@/lib/edit/shapeMask';
import { KeyedVideo } from './KeyedVideo';
import { assetUrl } from '@/lib/stage/assets';
import { BRAND_FONTS_CSS, type Brand } from '@/lib/stage/brand';
import type { Layer, Scene } from '@/lib/stage/scene';
import type { EditDoc, EditFormat, EditOverlay } from '@/lib/edit/doc';
import { canvasOf } from '@/lib/edit/layout';
import { overlayClock, overlayPieces, overlaysAt } from '@/lib/edit/overlays';
import { typed } from '@/lib/edit/overlayMotion';
import { keyedLayer } from '@/lib/edit/overlayKeys';
import type { Editor } from '../editor';
import { useEditedTime } from '../usePlayer';
import { useEditorKit } from './kit';
import { frameOf, MotionBox } from './MotionBox';
import { OverlayHandles } from './OverlayHandles';
import { OverlayTools } from './OverlayTools';
import { useOverlayClock } from './useOverlayClock';

/**
 * What was added to the edit, drawn above the people by the stage's own
 * renderer (the one the stream and the scene editor use), so a lower third or
 * a logo looks in an edit exactly as it did live. An overlay is drawn only
 * while the playhead is inside its span.
 *
 * Time: the renderer is wall-clock driven, an edit is not. Three things make
 * it follow the edit without changing live behaviour: videos and tickers are
 * steered from outside (useOverlayClock.ts); a slideshow is drawn as the one
 * image that is due; countdowns and clocks get the edit's time through
 * LayerStage's optional `clock`. Entry and exit animations run on the same
 * overlay clock (MotionBox.tsx), so they follow scrubbing and stay on the
 * overlay's real start and end through cuts.
 */

const TIMED_WIDGETS = ['countdown', 'clock', 'timer'];
export const usesClock = (l: Layer) => l.type === 'slideshow' || l.type === 'scene' || (l.type === 'widget' && TIMED_WIDGETS.includes(String(l.props.kind)));

/** The layer as drawn after `shown` seconds on screen. */
export function drawn(layer: Layer, shown: number): Layer {
  if (layer.type !== 'slideshow') return layer;
  const srcs = String(layer.props.srcs).split('|').filter(Boolean);
  const each = Math.max(1, Number(layer.props.seconds) || 8);
  return { ...layer, type: 'image', props: { src: srcs.length ? srcs[Math.floor(shown / each) % srcs.length] : '', fit: layer.props.fit } };
}

/**
 * What a widget reads as "now", ms: a clock starts from the moment kept in `until`, a timer from `until` ms on the take clock
 * (its time on screen in the edit), a countdown counts `until` ms down from zero.
 */
export const widgetNow = (layer: Layer, shown: number) => Math.round((layer.type === 'widget' && (layer.props.kind === 'clock' || layer.props.kind === 'timer') ? Number(layer.props.until) || 0 : 0) + shown * 1000);

/**
 * What an edit adds to one overlay's layer: its shape mask on the layer's box (lib/edit/maskImage.ts, the image
 * drawn at the layer's size on the export canvas, so preview and export use the same one) and, in the preview, a
 * keyed video (KeyedVideo.tsx; the export hands the page frames ffmpeg already keyed, app/export-layer).
 */
function decorFor(mask: ShapeMask | undefined, keyed: ChromaKey | undefined, format: EditFormat): LayerDecor | undefined {
  if (!mask && !keyed) return undefined;
  const canvas = canvasOf(format);
  return {
    frame: (l) => maskStyle(mask, Math.round((l.w / 100) * canvas.w), Math.round((l.h / 100) * canvas.h)),
    content: (l) => (keyed && l.type === 'video' && l.props.src ? <KeyedVideo src={assetUrl(String(l.props.src))} fit={String(l.props.fit ?? 'cover')} keyColor={keyed} /> : undefined),
  };
}

/** One overlay as the preview draws it. The export (app/export-layer) draws the same component with `mode="live"`, so empty slots show nothing. */
export const OverlayLayer = memo(function OverlayLayer({ layer, tenths, brand, scenes, format, mode = 'edit', mask, keyed }: { layer: Layer; /** Tenths of a second on screen; 0 for layers that do not change with time. */ tenths: number; brand: Brand; scenes: Scene[]; format: EditFormat; mode?: StageMode; /** EditOverlay.mask */ mask?: ShapeMask; /** EditOverlay.key, preview only */ keyed?: ChromaKey }) {
  const shown = tenths / 10;
  const decorate = useMemo(() => decorFor(mask, keyed, format), [mask, keyed, format]);
  return <LayerStage scene={{ id: `edit-${layer.id}`, name: layer.name, layers: [drawn(layer, shown)] }} people={[]} screen={null} mode={mode} accent={brand.colors.accent} brand={brand} asset={assetUrl} scenes={scenes} canvas={canvasOf(format)} clock={widgetNow(layer, shown)} decorate={decorate} />;
});

/** Seconds the overlay is seen in the edit (its kept pieces): the length its entry and exit animations fit in. */
export const seenFor = (doc: EditDoc, o: EditOverlay) => overlayPieces(doc, o).reduce((sum, p) => sum + (p.to - p.from), 0);

export function OverlayStage({ editor }: { editor: Editor }) {
  const { store, player } = editor;
  const doc = store.doc;
  const kit = useEditorKit();
  const host = useRef<HTMLDivElement>(null);
  const t = useEditedTime(player, 30);
  useOverlayClock(host, editor);
  if (doc.overlays.length === 0) return null;
  // Keyframes say where each one is at this moment (lib/edit/overlayKeys.ts); the animation is drawn on top of that.
  const shown = overlaysAt(doc, t).map((o) => (o.keys?.length ? { ...o, layer: keyedLayer(o, overlayClock(doc, o, t) ?? 0) } : o));
  return (
    <div ref={host} data-testid="edit-overlays" className="absolute inset-0">
      <link rel="stylesheet" href={BRAND_FONTS_CSS} />
      {shown.map((o) => {
        const clock = overlayClock(doc, o, t) ?? 0;
        const frame = frameOf(o, clock, seenFor(doc, o), doc.format);
        return <MotionBox key={o.id} frame={frame}><OverlayLayer layer={typed(o.layer, frame)} tenths={usesClock(o.layer) ? Math.floor(clock * 10) : 0} brand={kit.brand} scenes={kit.drawable} format={doc.format} mask={o.mask} keyed={o.key} /></MotionBox>;
      })}
      <OverlayHandles editor={editor} shown={shown} box={host} />
      <OverlayTools editor={editor} shown={shown} host={host} />
    </div>
  );
}
