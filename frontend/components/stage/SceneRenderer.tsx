'use client';

import { memo, useEffect, useRef } from 'react';
import { autoLayout, type Rect } from '@/lib/stage/layout';
import type { Scene, StagePerson as StageTile } from '@/lib/stage/scene';
import { SeatDrag, type SeatControls } from './SeatDrag';
import { CANVAS, PORTRAIT_SAFE, SQUARE_SAFE, canvasScene, type CanvasFormat } from '@/lib/stage/vertical';
import { newLayer } from '@/lib/stage/scene';
import { fontFacesCss, fontsHref, type Brand } from '@/lib/stage/brand';
import { LayerStage, type StageMode } from './LayerStage';
import { SceneTransition } from './SceneTransition';
import { TilePhoto } from '@/components/studio/TilePhoto';

/**
 * Draws the stage: what viewers of the stream see. The same component renders
 * inside the LiveKit egress template (the stream) and, from S1, the studio
 * preview, so the host sees exactly what goes out. Pure: it gets tiles and a
 * look, and knows nothing about rooms, sockets or where it runs (desktop-ready,
 * docs/setups/PLAN.md S0). Sizes are percentages and container units, so it
 * is identical at 1920x1080 and in a small preview.
 */

export type { StagePerson as StageTile } from '@/lib/stage/scene';
export interface StageScreen { key: string; name: string; stream: MediaStream }
export interface SceneLook { background: string; accent: string; nameTags: boolean }

export const DEFAULT_LOOK: SceneLook = { background: '#121316', accent: '#C7F000', nameTags: true };

function Video({ stream, fit, position }: { stream: MediaStream; fit: 'cover' | 'contain'; position?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== stream) el.srcObject = stream;
  }, [stream]);
  return <video ref={ref} autoPlay muted playsInline className="h-full w-full" style={{ objectFit: fit, objectPosition: position }} />;
}

const box = (r: Rect) => ({ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` });

function Tile({ tile, rect, look, seats }: { tile: StageTile; rect: Rect; look: SceneLook; seats?: SeatControls }) {
  return (
    <div className="absolute overflow-hidden" style={{ ...box(rect), borderRadius: '1.2cqw', background: '#2B2E33', boxShadow: tile.speaking ? `0 0 0 0.25cqw ${look.accent}` : 'none' }}>
      <SeatDrag seat={tile.key} controls={seats}>
      {tile.stream && tile.cameraOn
        ? <div className="h-full w-full" style={{ transform: tile.flip ? 'scaleX(-1)' : undefined }}><Video stream={tile.stream} fit={tile.fit === 'fit' ? 'contain' : 'cover'} position={`${tile.flip ? 100 - (tile.fx ?? 50) : tile.fx ?? 50}% ${tile.fy ?? 50}%`} /></div>
        : <div className="grid h-full w-full place-items-center"><span data-testid="stage-avatar" className="grid aspect-square w-[22%] place-items-center overflow-hidden rounded-full font-semibold" style={{ background: look.accent, color: '#0B0A0A', fontSize: `${rect.w * 0.09}cqw` }}><TilePhoto src={tile.photo} fallback={tile.name.charAt(0).toUpperCase()} /></span></div>}
      {look.nameTags && (
        <span className="absolute flex items-center" style={{ left: '3%', bottom: '5%', gap: '0.4cqw', padding: '0.35cqw 0.8cqw', borderRadius: '0.5cqw', background: 'rgba(11,10,10,0.72)', color: '#fff', fontSize: `${Math.max(1, rect.w * 0.028)}cqw`, fontWeight: 600 }}>
          <span style={{ width: '0.3cqw', alignSelf: 'stretch', background: look.accent, borderRadius: '0.2cqw' }} />
          {tile.name}
        </span>
      )}
      </SeatDrag>
    </div>
  );
}

interface RendererProps {
  tiles: StageTile[];
  screen?: StageScreen | null;
  /** Every screen shared on stage, in order (components/stage/programTiles.ts programScreens), for screen sources set to a second or third share. */
  screens?: StageScreen[];
  look?: SceneLook;
  /** A setup's scene (layers). Without one, the automatic layout is used. */
  scene?: Scene | null;
  mode?: StageMode;
  /** Turns a stored media path (/api/setups/assets/...) into a loadable URL. */
  asset?: (src: string) => string;
  /** The host's captured sources (webcam, screen/window) by layer id. */
  sources?: Map<string, MediaStream>;
  /** Every scene of the setup, for Scene sources (the editor). */
  scenes?: Scene[];
  /** Studio preview only: drag people to swap seats and click one to frame them. */
  seats?: SeatControls;
  /** 16:9 (default) or the 9:16 vertical version of the same scene. */
  format?: CanvasFormat;
  /** The scene's layers are already placed for this canvas (the editor's 9:16 view). */
  placed?: boolean;
  /** The setup's brand kit; scenes' colour and font tokens resolve to it. */
  brand?: Brand;
  /** No canvas colour: graphics over the viewer's own picture (the overlay link page, OBS browser source). */
  transparent?: boolean;
  /** This is the stream itself (egress): animations ignore reduced-motion, which applies to the studio only. */
  output?: boolean;
}

/** Fonts a scene's text layers picked by name (not through the brand's tokens). */
const fontsOf = (scene: Scene | null | undefined): string[] => (scene ? scene.layers.map((l) => String(l.props.font ?? '')).filter((f) => f && !f.startsWith('@')) : []);

/** Without a setup, a 9:16 or 1:1 stream is everyone in that canvas's safe box. */
const fallback = (safe: { top: number; bottom: number; side: number }): Scene => ({
  id: 'canvas-auto', name: 'Auto',
  layers: [newLayer('grid', { id: 'canvas-grid', x: safe.side, y: safe.top, w: 100 - safe.side * 2, h: 100 - safe.top - safe.bottom })],
  transition: { type: 'cut', ms: 0, src: '', cutAt: 0 },
});
const FALLBACK = { portrait: fallback(PORTRAIT_SAFE), square: fallback(SQUARE_SAFE) };
const ASPECT_CLASS: Record<CanvasFormat, string> = { landscape: 'aspect-video', portrait: 'aspect-[9/16]', square: 'aspect-square' };

const identity = (s: string) => s;

/** Memoized: the studio passes memoized tiles and sources (ProgramStage, StreamPreviewPanel), so a re-render above with the same picture skips the scene. */
export const SceneRenderer = memo(function SceneRenderer({ tiles, screen, screens, look = DEFAULT_LOOK, scene, mode = 'live', asset = identity, sources, scenes, seats, format = 'landscape', placed = false, brand, transparent = false, output = false }: RendererProps) {
  const other = format === 'landscape' ? null : format;
  const shown = scene ?? (other ? FALLBACK[other] : null);
  if (shown) {
    return (
      <div className={`relative w-full overflow-hidden ${ASPECT_CLASS[format]}`} style={{ background: transparent ? 'transparent' : brand?.colors.background ?? look.background, containerType: 'size' }}>
        {brand && <link rel="stylesheet" href={fontsHref(brand, fontsOf(scene))} />}
        {brand?.fontFiles?.length ? <style>{fontFacesCss(brand, asset)}</style> : null}
        <SceneTransition scene={shown} animate={mode === 'live'} asset={asset} brand={brand} output={output}
          render={(s, b) => <LayerStage scene={other && !placed ? canvasScene(s, other) : s} people={tiles} screen={screen?.stream ?? null} screens={screens?.map((x) => x.stream)} mode={mode} accent={look.accent} brand={brand ? b : undefined} asset={asset} sources={sources} scenes={scenes} seats={seats} canvas={CANVAS[format]} output={output} fillEmptyScreen={!transparent} />} />
      </div>
    );
  }
  const layout = autoLayout(tiles.length, Boolean(screen));
  return (
    <div className="relative aspect-video w-full overflow-hidden" style={{ background: look.background, containerType: 'size' }}>
      {screen && layout.screen && (
        <div className="absolute overflow-hidden bg-black" style={{ ...box(layout.screen), borderRadius: '1cqw' }}>
          <Video stream={screen.stream} fit="contain" />
        </div>
      )}
      {tiles.map((t, i) => <Tile key={t.key} tile={t} rect={layout.people[i]} look={look} seats={seats} />)}
    </div>
  );
});
