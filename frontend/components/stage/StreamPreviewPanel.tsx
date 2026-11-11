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
}

export function StreamPreviewPanel({ isOpen, onClose, onStage, stageOrder, me, hostId, scene, sources }: Props) {
  const tiles: StageTile[] = stageOrder.flatMap((id) => {
    if (id === me.id) return me.onStage ? [{ key: id, name: me.name, stream: me.stream, cameraOn: me.cameraOn, host: id === hostId }] : [];
    const p = onStage.get(id);
    return p ? [{ key: id, name: p.userName, stream: p.stream, cameraOn: p.isCameraOn, host: id === hostId }] : [];
  });
  const sharer = Array.from(onStage.values()).find((p) => p.isScreenSharing && p.screenStream);
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" width="w-[420px]" edge="right-14" title="What viewers see">
      <div className="space-y-3 p-5">
        <div className="overflow-hidden rounded-cue border border-white/[0.08]">
          <SceneRenderer tiles={tiles} scene={scene} asset={assetUrl} sources={sources} screen={sharer?.screenStream ? { key: `${sharer.userId}-screen`, name: sharer.userName, stream: sharer.screenStream } : null} />
        </div>
        <p className="text-xs leading-relaxed text-cue-muted">This is the stream: only people on stage, in this layout, with name tags. Backstage guests and producers never appear in it.</p>
      </div>
    </Sheet>
  );
}
