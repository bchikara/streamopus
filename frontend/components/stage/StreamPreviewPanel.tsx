'use client';

import { Sheet } from '@/components/cue/Sheet';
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
  /** The host's captured scene sources by key (see useSceneSources). */
  sources?: Map<string, MediaStream>;
  /** Studio Mode (OBS): the scene picked to go next, shown above the live one with a Transition button. */
  next?: Scene | null;
  onTransition?: () => void;
}

export function StreamPreviewPanel({ isOpen, onClose, onStage, stageOrder, me, hostId, scene, sources, next, onTransition }: Props) {
  const tiles: StageTile[] = stageOrder.flatMap((id) => {
    if (id === me.id) return me.onStage ? [{ key: id, name: me.name, stream: me.stream, cameraOn: me.cameraOn, host: id === hostId }] : [];
    const p = onStage.get(id);
    return p ? [{ key: id, name: p.userName, stream: p.stream, cameraOn: p.isCameraOn, host: id === hostId }] : [];
  });
  const sharer = Array.from(onStage.values()).find((p) => p.isScreenSharing && p.screenStream);
  const screen = sharer?.screenStream ? { key: `${sharer.userId}-screen`, name: sharer.userName, stream: sharer.screenStream } : null;
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" width="w-[420px]" edge="right-14" title="What viewers see">
      <div className="space-y-3 p-5">
        {next && (
          <div>
            <p className="mb-1.5 flex items-center justify-between text-xs font-semibold text-cue-muted"><span>Preview: {next.name}</span>
              <button type="button" onClick={onTransition} className="rounded-full bg-cue-lime px-3 py-1 text-xs font-semibold text-cue-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50">Transition</button>
            </p>
            <div className="overflow-hidden rounded-cue border-2 border-dashed border-cue-lime/60">
              <SceneRenderer tiles={tiles} scene={next} mode="edit" asset={assetUrl} sources={sources} screen={screen} />
            </div>
          </div>
        )}
        {next && <p className="text-xs font-semibold text-cue-muted">Program: {scene?.name ?? 'Auto layout'}</p>}
        <div className={`overflow-hidden rounded-cue border ${next ? 'border-cue-live/60' : 'border-white/[0.08]'}`}>
          <SceneRenderer tiles={tiles} scene={scene} asset={assetUrl} sources={sources} screen={screen} />
        </div>
        <p className="text-xs leading-relaxed text-cue-muted">This is the stream: only people on stage, in this layout, with name tags. Backstage guests and producers never appear in it.</p>
      </div>
    </Sheet>
  );
}
