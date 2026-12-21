'use client';

import { useState, type ReactNode } from 'react';
import { Sheet } from '@/components/cue/Sheet';
import type { SeatLook } from '@/lib/studio/routing';
import type { Brand } from '@/lib/stage/brand';
import { SeatFraming } from './SeatFraming';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { SceneRenderer, type StageTile } from './SceneRenderer';
import type { Scene } from '@/lib/stage/scene';
import { assetUrl } from '@/lib/stage/assets';
import { programScreen, programScreens, programTiles } from './programTiles';
import { useMyTilePhoto } from '@/components/studio/TilePhoto';
import { usePhoneCameras } from '@/lib/phoneCamera/usePhoneCameras';
import { isPhoneKey } from '@/lib/phoneCamera/identity';

/**
 * The Scenes panel: "what viewers see" on top (the same SceneRenderer the
 * stream uses, app/egress, fed from the same stage list) and the scene list
 * below it, like OBS's preview and scene dock. Host and producers only.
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
  /** Who lined up `next` ('you' or a crew member's name); the pick is shared by the crew. */
  nextBy?: string | null;
  onTransition?: () => void;
  /** Per-person framing, and the calls that change seats and framing for everyone. */
  looks?: Record<string, SeatLook>;
  onSwap?: (a: string, b: string) => void;
  onLook?: (userId: string, look: SeatLook) => void;
  /** The scene list (SceneList), shown under the preview. */
  children?: ReactNode;
  /** The stage already shows the 16:9 program, so the panel does not repeat it. */
  programOnStage?: boolean;
}

export function StreamPreviewPanel({ isOpen, onClose, onStage, stageOrder, me, hostId, scene, brand, sources, next, nextBy, onTransition, looks = {}, onSwap, onLook, children, programOnStage = false }: Props) {
  const [picked, setPicked] = useState<string | null>(null);
  const [format, setFormat] = useState<'landscape' | 'portrait' | 'square'>('landscape');
  const [showSeats, setShowSeats] = useState(false);
  const portrait = format === 'portrait';
  const narrow = format === 'portrait' ? 'mx-auto w-[62%]' : format === 'square' ? 'mx-auto w-[80%]' : '';
  const myPhoto = useMyTilePhoto();
  const phones = usePhoneCameras();
  const tiles: StageTile[] = programTiles({ onStage, stageOrder, me: { ...me, photo: myPhoto }, hostId, looks }, phones);
  const selected = tiles.find((t) => t.key === picked) ?? null;
  // A phone camera keeps its seat right after its owner (backend readStageState): it is never picked to swap.
  const seats = onSwap ? { selected: selected?.key ?? null, onSelect: (k: string) => { if (!isPhoneKey(k)) setPicked((cur) => (cur === k ? null : k)); }, onSwap, accent: '#C7F000' } : undefined;
  const screen = programScreen(onStage);
  const screens = programScreens(onStage);
  const hint = 'text-[12px] leading-relaxed text-[#4A4E55]';
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" docked title="Scenes">
      <div className="space-y-4 p-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-semibold">{next ? `On air: ${scene?.name ?? 'Auto layout'}` : 'What viewers see'}</p>
            <div role="radiogroup" aria-label="Which stream to preview" className="flex rounded-full border-[1.5px] border-black p-0.5">
              {([['landscape', '16:9'], ['portrait', '9:16'], ['square', '1:1']] as const).map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={format === value} onClick={() => setFormat(value)}
                  className={`rounded-full px-2.5 py-0.5 text-[12px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-black ${format === value ? 'bg-black text-white' : 'text-[#4A4E55] hover:text-black'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {programOnStage && format === 'landscape' && !selected ? (
            <p className={hint}>The stage shows this picture now. Pick 9:16 or 1:1 to check the other streams, or{' '}
              <button type="button" className="font-medium text-black underline underline-offset-2" onClick={() => setShowSeats(true)}>arrange seats here</button>.</p>
          ) : null}
          {(!programOnStage || format !== 'landscape' || showSeats || selected) && (
            <div className={`overflow-hidden rounded-[14px] border-[1.5px] border-black bg-[#111] ${narrow}`}>
              <SceneRenderer tiles={tiles} scene={scene} asset={assetUrl} sources={sources} screen={screen} screens={screens} seats={seats} format={format} brand={brand} />
            </div>
          )}
          {seats && tiles.length > 1 && !selected && (!programOnStage || showSeats) && <p className={hint}>Drag a person onto someone else to swap seats. Click a person to frame them.</p>}
          {selected && onLook && (
            <SeatFraming name={selected.name} look={{ fit: selected.fit ?? 'fill', fx: selected.fx ?? 50, fy: selected.fy ?? 50, flip: Boolean(selected.flip) }} onChange={(look) => onLook(selected.key, look)} onDone={() => setPicked(null)} />
          )}
          {portrait && <p className={hint}>Destinations set to 9:16 get this picture. People sit in the phone-safe area.</p>}
          {format === 'square' && <p className={hint}>Destinations set to 1:1 get this picture.</p>}
        </div>
        {next && (
          <div role="region" aria-label="Next scene preview" className="space-y-2">
            <p className="flex items-center justify-between text-[13px] font-semibold"><span>Next: {next.name}{nextBy && <span className="ml-2 font-normal text-[#4A4E55]">Lined up by {nextBy}</span>}</span>
              <button type="button" onClick={onTransition} className="rounded-full border-[1.5px] border-black bg-[#C7F000] px-3 py-1 text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">Transition</button>
            </p>
            <div className={`overflow-hidden rounded-[14px] border-[1.5px] border-dashed border-black bg-[#111] ${narrow ? 'mx-auto w-1/2' : ''}`}>
              <SceneRenderer tiles={tiles} scene={next} mode="edit" asset={assetUrl} sources={sources} screen={screen} screens={screens} format={format} brand={brand} />
            </div>
          </div>
        )}
        {children}
        <p className={hint}>Only people on stage appear in the stream. Backstage guests and producers never do.</p>
      </div>
    </Sheet>
  );
}
