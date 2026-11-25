import type { SeatLook } from '@/lib/studio/routing';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import type { StageTile, StageScreen } from './SceneRenderer';

/** Who is in the program, in seat order, the same way the stream page (app/egress) builds it. */
export interface ProgramInput {
  onStage: Map<string, StudioParticipant>;
  stageOrder: string[];
  me: { id: string; name: string; stream: MediaStream | null; cameraOn: boolean; onStage: boolean; photo?: string | null };
  hostId: string;
  looks?: Record<string, SeatLook>;
}

export function programTiles({ onStage, stageOrder, me, hostId, looks = {} }: ProgramInput): StageTile[] {
  return stageOrder.flatMap((id) => {
    if (id === me.id) return me.onStage ? [{ key: id, name: me.name, photo: me.photo ?? null, stream: me.stream, cameraOn: me.cameraOn, host: id === hostId, ...looks[id] }] : [];
    const p = onStage.get(id);
    return p ? [{ key: id, name: p.userName, photo: p.photo ?? null, stream: p.stream, cameraOn: p.isCameraOn, host: id === hostId, ...looks[id] }] : [];
  });
}

export function programScreen(onStage: Map<string, StudioParticipant>): StageScreen | null {
  const sharer = Array.from(onStage.values()).find((p) => p.isScreenSharing && p.screenStream);
  return sharer?.screenStream ? { key: `${sharer.userId}-screen`, name: sharer.userName, stream: sharer.screenStream } : null;
}
