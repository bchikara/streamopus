'use client';

import { useState } from 'react';
import { Sheet } from '@/components/cue/Sheet';
import type { SeatLook } from '@/lib/studio/routing';
import type { Brand } from '@/lib/stage/brand';
import { SeatFraming } from './SeatFraming';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { SceneRenderer, type StageTile } from './SceneRenderer';
import type { Scene } from '@/lib/stage/scene';
import { assetUrl } from '@/lib/stage/assets';

/**
 * "What viewers see": the same SceneRenderer the stream uses (app/egress),
 * fed from the same stage list, so the host can check the output while
 * running the show. Host and producers only.
 */

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onStage: Map<string, StudioParticipant>;
  stageOrder: string[];
  me: { id: string; name: string; stream: MediaStream | null; cameraOn: boolean; onStage: boolean };
  hostId: string;
  scene: Scene | null;
  /** The live setup's brand kit. */
  brand?: Brand;
  /** The host's captured scene sources by key (see useSceneSources). */
  sources?: Map<string, MediaStream>;
  /** Studio Mode (OBS): the scene picked to go next, shown above the live one with a Transition button. */
  next?: Scene | null;
  onTransition?: () => void;
  /** Per-person framing, and the calls that change seats and framing for everyone. */
  looks?: Record<string, SeatLook>;
  onSwap?: (a: string, b: string) => void;
  onLook?: (userId: string, look: SeatLook) => void;
}

export function StreamPreviewPanel({ isOpen, onClose, onStage, stageOrder, me, hostId, scene, brand, sources, next, onTransition, looks = {}, onSwap, onLook }: Props) {
  const [picked, setPicked] = useState<string | null>(null);
  const [format, setFormat] = useState<'landscape' | 'portrait' | 'square'>('landscape');
  const portrait = format === 'portrait';
  const narrow = format === 'portrait' ? 'mx-auto w-[62%]' : format === 'square' ? 'mx-auto w-[80%]' : '';
  const tiles: StageTile[] = stageOrder.flatMap((id) => {
    if (id === me.id) return me.onStage ? [{ key: id, name: me.name, stream: me.stream, cameraOn: me.cameraOn, host: id === hostId, ...looks[id] }] : [];
    const p = onStage.get(id);
    return p ? [{ key: id, name: p.userName, stream: p.stream, cameraOn: p.isCameraOn, host: id === hostId, ...looks[id] }] : [];
  });
  const selected = tiles.find((t) => t.key === picked) ?? null;
  const seats = onSwap ? { selected: selected?.key ?? null, onSelect: (k: string) => setPicked((cur) => (cur === k ? null : k)), onSwap, accent: '#C7F000' } : undefined;
  const sharer = Array.from(onStage.values()).find((p) => p.isScreenSharing && p.screenStream);
  const screen = sharer?.screenStream ? { key: `${sharer.userId}-screen`, name: sharer.userName, stream: sharer.screenStream } : null;
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" width="w-[420px]" edge="right-14" title="What viewers see">
      <div className="space-y-3 p-5">
        <div role="radiogroup" aria-label="Which stream to preview" className="grid grid-cols-3 gap-1 rounded-full bg-white/[0.05] p-1">
          {([['landscape', '16:9'], ['portrait', '9:16'], ['square', '1:1']] as const).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={format === value} onClick={() => setFormat(value)}
              className={`rounded-full py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 ${format === value ? 'bg-cue-lime text-cue-bg' : 'text-cue-muted hover:text-cue-text'}`}>
              {label}
            </button>
          ))}
        </div>
        {next && (
          <div>
            <p className="mb-1.5 flex items-center justify-between text-xs font-semibold text-cue-muted"><span>Preview: {next.name}</span>
              <button type="button" onClick={onTransition} className="rounded-full bg-cue-lime px-3 py-1 text-xs font-semibold text-cue-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50">Transition</button>
            </p>
            <div className={`overflow-hidden rounded-cue border-2 border-dashed border-cue-lime/60 ${narrow ? 'mx-auto w-1/2' : ''}`}>
              <SceneRenderer tiles={tiles} scene={next} mode="edit" asset={assetUrl} sources={sources} screen={screen} format={format} brand={brand} />
            </div>
          </div>
        )}
        {next && <p className="text-xs font-semibold text-cue-muted">Program: {scene?.name ?? 'Auto layout'}</p>}
        <div className={`overflow-hidden rounded-cue border ${next ? 'border-cue-live/60' : 'border-white/[0.08]'} ${narrow}`}>
          <SceneRenderer tiles={tiles} scene={scene} asset={assetUrl} sources={sources} screen={screen} seats={seats} format={format} brand={brand} />
        </div>
        {portrait && <p className="text-xs leading-relaxed text-cue-muted">The vertical stream follows this scene: people sit in the phone-safe area, titles stay clear of the app&apos;s buttons. Destinations set to 9:16 get this picture.</p>}
        {format === 'square' && <p className="text-xs leading-relaxed text-cue-muted">The square stream follows this scene. Destinations set to 1:1 get this picture.</p>}
        {seats && tiles.length > 1 && !selected && <p className="text-xs leading-relaxed text-cue-muted">Drag a person onto someone else to swap seats. Click a person to frame them.</p>}
        {selected && onLook && (
          <SeatFraming name={selected.name} look={{ fit: selected.fit ?? 'fill', fx: selected.fx ?? 50, fy: selected.fy ?? 50 }} onChange={(look) => onLook(selected.key, look)} onDone={() => setPicked(null)} />
        )}
        <p className="text-xs leading-relaxed text-cue-muted">This is the stream: only people on stage, in this layout, with name tags. Backstage guests and producers never appear in it.</p>
      </div>
    </Sheet>
  );
}
