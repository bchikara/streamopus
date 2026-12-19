'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { RoomEvent, Track, type Room } from 'livekit-client';
import { ownerOfPhone } from './identity';
import { streamForTrack } from '@/lib/streaming/trackStream';

/**
 * The phone cameras in the room, by owner (`phone:<user id>`, backend
 * services/phoneCamera.ts). They never become participant tiles
 * (lib/streaming/LiveKitManager.ts leaves them out); the studio watches the
 * room once (`useWatchPhoneCameras`) and every view that needs them (Program,
 * the camera menu, the crew's "on stage" switch) reads this store.
 * `stream` is null while the picture is not received; `name` is the owner's.
 */

export interface PhoneCam { ownerId: string; name: string; stream: MediaStream | null }

const EMPTY: ReadonlyMap<string, PhoneCam> = new Map();
let current: ReadonlyMap<string, PhoneCam> = EMPTY;
const listeners = new Set<() => void>();

function publish(next: ReadonlyMap<string, PhoneCam>): void {
  const same = current.size === next.size && [...next].every(([k, v]) => current.get(k)?.stream === v.stream && current.get(k)?.name === v.name);
  if (same) return;
  current = next;
  listeners.forEach((l) => l());
}

export const phoneCamStore = {
  get: (): ReadonlyMap<string, PhoneCam> => current,
  subscribe: (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
};

function read(room: Room): Map<string, PhoneCam> {
  const out = new Map<string, PhoneCam>();
  room.remoteParticipants.forEach((p) => {
    const owner = ownerOfPhone(p.identity);
    if (!owner) return;
    const pub = p.getTrackPublication(Track.Source.Camera);
    const mst = pub?.isSubscribed && !pub.isMuted ? pub.track?.mediaStreamTrack : undefined;
    out.set(owner, { ownerId: owner, name: p.name || '', stream: mst ? streamForTrack(mst) : null });
  });
  return out;
}

/** Watches the studio's room for phone cameras (one caller: the studio view). */
export function useWatchPhoneCameras(room: Room | null): void {
  useEffect(() => {
    if (!room) { publish(EMPTY); return; }
    const refresh = () => publish(read(room));
    const events = [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished,
      RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.Reconnected] as const;
    events.forEach((e) => room.on(e, refresh));
    refresh();
    return () => { events.forEach((e) => room.off(e, refresh)); publish(EMPTY); };
  }, [room]);
}

/** The phone cameras in the room now, by owner. */
export function usePhoneCameras(): ReadonlyMap<string, PhoneCam> {
  return useSyncExternalStore(phoneCamStore.subscribe, phoneCamStore.get, () => EMPTY);
}
