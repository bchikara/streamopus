'use client';

import { useEffect, useState } from 'react';
import { RoomEvent, Track, type Room } from 'livekit-client';

/**
 * The host's scene sources (extra webcams, screens, capture cards) as another
 * studio client sees them: the `src:<key>` video tracks the host publishes for
 * the stream renderer (components/studio/backstage/useSceneSources.ts).
 * A producer's Stream view and a guest's What viewers see draw the same
 * layers as the stream this way (audit bug 6: they were captured and drawn
 * only on the host's own machine). Only pictures are received; the sound
 * stays on the stream. Keyed like the host's own map (camera:<id>, display).
 */
export function useRemoteSceneSources({ getRoom, watch, hostId, enabled }: {
  getRoom: () => Room | null;
  watch: (identity: string | null) => void;
  hostId: string | null | undefined;
  enabled: boolean;
}): Map<string, MediaStream> {
  const [streams, setStreams] = useState<Map<string, MediaStream>>(() => new Map());
  const on = enabled && Boolean(hostId);

  useEffect(() => {
    const room = getRoom();
    if (!on || !room || !hostId) { setStreams(new Map()); return; }
    watch(hostId);
    const refresh = () => {
      const next = new Map<string, MediaStream>();
      room.remoteParticipants.get(hostId)?.trackPublications.forEach((pub) => {
        const track = pub.track?.mediaStreamTrack;
        if (pub.kind !== Track.Kind.Video || !pub.trackName.startsWith('src:') || !pub.isSubscribed || !track) return;
        next.set(pub.trackName.slice(4), new MediaStream([track]));
      });
      setStreams((cur) => (sameStreams(cur, next) ? cur : next));
    };
    const events = [RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected] as const;
    events.forEach((e) => room.on(e, refresh));
    refresh();
    return () => {
      events.forEach((e) => room.off(e, refresh));
      watch(null);
    };
  }, [on, hostId, getRoom, watch]);

  return streams;
}

function sameStreams(a: Map<string, MediaStream>, b: Map<string, MediaStream>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, s] of b) if (a.get(k)?.getTracks()[0]?.id !== s.getTracks()[0]?.id) return false;
  return true;
}
