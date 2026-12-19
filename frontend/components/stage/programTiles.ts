import type { SeatLook } from '@/lib/studio/routing';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import type { StageTile, StageScreen } from './SceneRenderer';
import { ownerOfPhone } from '@/lib/phoneCamera/identity';
import type { PhoneCam } from '@/lib/phoneCamera/usePhoneCameras';

/** Who is in the program, in seat order, the same way the stream page (app/egress) builds it. */
export interface ProgramInput {
  onStage: Map<string, StudioParticipant>;
  stageOrder: string[];
  me: { id: string; name: string; stream: MediaStream | null; cameraOn: boolean; onStage: boolean; photo?: string | null };
  hostId: string;
  looks?: Record<string, SeatLook>;
}

/** A phone camera seat (`phone:<owner>`, lib/phoneCamera): the owner's name, the phone's picture. */
function phoneTile(id: string, phones: ReadonlyMap<string, PhoneCam> | undefined): StageTile[] {
  const owner = ownerOfPhone(id);
  const cam = owner ? phones?.get(owner) : undefined;
  return cam ? [{ key: id, name: cam.name || 'Phone', photo: null, stream: cam.stream, cameraOn: Boolean(cam.stream) }] : [];
}

export function programTiles({ onStage, stageOrder, me, hostId, looks = {} }: ProgramInput, phones?: ReadonlyMap<string, PhoneCam>): StageTile[] {
  return stageOrder.flatMap((id) => {
    if (ownerOfPhone(id)) return phoneTile(id, phones);
    if (id === me.id) return me.onStage ? [{ key: id, name: me.name, photo: me.photo ?? null, stream: me.stream, cameraOn: me.cameraOn, host: id === hostId, ...looks[id] }] : [];
    const p = onStage.get(id);
    return p ? [{ key: id, name: p.userName, photo: p.photo ?? null, stream: p.stream, cameraOn: p.isCameraOn, host: id === hostId, ...looks[id] }] : [];
  });
}

/** Every screen shared on stage, in order: each person's ordinary share, then their second and third (live-multi-screenshare). */
export function programScreens(onStage: Map<string, StudioParticipant>): StageScreen[] {
  return Array.from(onStage.values()).flatMap((p) => [p.screenStream, ...(p.extraScreens ?? [])].flatMap((stream, i) => (
    stream ? [{ key: `${p.userId}-screen${i ? `-${i + 1}` : ''}`, name: i ? `${p.userName} (screen ${i + 1})` : p.userName, stream }] : [])));
}

export function programScreen(onStage: Map<string, StudioParticipant>): StageScreen | null {
  const sharer = Array.from(onStage.values()).find((p) => p.isScreenSharing && p.screenStream);
  return sharer?.screenStream ? { key: `${sharer.userId}-screen`, name: sharer.userName, stream: sharer.screenStream } : null;
}
