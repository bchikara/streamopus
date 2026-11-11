'use client';

import { useEffect, useRef } from 'react';
import { autoLayout, type Rect } from '@/lib/stage/layout';
import type { Scene } from '@/lib/stage/scene';
import { LayerStage, type StageMode } from './LayerStage';
import { SceneTransition } from './SceneTransition';

/**
 * Draws the stage: what viewers of the stream see. The same component renders
 * inside the LiveKit egress template (the stream) and, from S1, the studio
 * preview, so the host sees exactly what goes out. Pure: it gets tiles and a
 * look, and knows nothing about rooms, sockets or where it runs (desktop-ready,
 * docs/setups/PLAN.md S0). Sizes are percentages and container units, so it
 * is identical at 1920x1080 and in a small preview.
 */

export interface StageTile { key: string; name: string; stream: MediaStream | null; cameraOn: boolean; speaking?: boolean; host?: boolean }
export interface StageScreen { key: string; name: string; stream: MediaStream }
export interface SceneLook { background: string; accent: string; nameTags: boolean }

export const DEFAULT_LOOK: SceneLook = { background: '#121316', accent: '#C7F000', nameTags: true };

function Video({ stream, fit }: { stream: MediaStream; fit: 'cover' | 'contain' }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== stream) el.srcObject = stream;
  }, [stream]);
  return <video ref={ref} autoPlay muted playsInline className="h-full w-full" style={{ objectFit: fit }} />;
}

const box = (r: Rect) => ({ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` });

function Tile({ tile, rect, look }: { tile: StageTile; rect: Rect; look: SceneLook }) {
  return (
    <div className="absolute overflow-hidden" style={{ ...box(rect), borderRadius: '1.2cqw', background: '#2B2E33', boxShadow: tile.speaking ? `0 0 0 0.25cqw ${look.accent}` : 'none' }}>
      {tile.stream && tile.cameraOn
        ? <Video stream={tile.stream} fit="cover" />
        : <div className="grid h-full w-full place-items-center"><span className="grid aspect-square w-[22%] place-items-center rounded-full font-semibold" style={{ background: look.accent, color: '#0B0A0A', fontSize: `${rect.w * 0.09}cqw` }}>{tile.name.charAt(0).toUpperCase()}</span></div>}
      {look.nameTags && (
        <span className="absolute flex items-center" style={{ left: '3%', bottom: '5%', gap: '0.4cqw', padding: '0.35cqw 0.8cqw', borderRadius: '0.5cqw', background: 'rgba(11,10,10,0.72)', color: '#fff', fontSize: `${Math.max(1, rect.w * 0.028)}cqw`, fontWeight: 600 }}>
          <span style={{ width: '0.3cqw', alignSelf: 'stretch', background: look.accent, borderRadius: '0.2cqw' }} />
          {tile.name}
        </span>
      )}
    </div>
  );
}

interface RendererProps {
  tiles: StageTile[];
  screen?: StageScreen | null;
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
}

export function SceneRenderer({ tiles, screen, look = DEFAULT_LOOK, scene, mode = 'live', asset = (s) => s, sources, scenes }: RendererProps) {
  if (scene) {
    return (
      <div className="relative aspect-video w-full overflow-hidden" style={{ background: look.background, containerType: 'size' }}>
        <SceneTransition scene={scene} animate={mode === 'live'} asset={asset}
          render={(s) => <LayerStage scene={s} people={tiles} screen={screen?.stream ?? null} mode={mode} accent={look.accent} asset={asset} sources={sources} scenes={scenes} />} />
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
      {tiles.map((t, i) => <Tile key={t.key} tile={t} rect={layout.people[i]} look={look} />)}
    </div>
  );
}
