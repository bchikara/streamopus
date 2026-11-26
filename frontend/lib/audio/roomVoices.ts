import { Track, type Room } from 'livekit-client';

/**
 * The voices a studio browser ducks under: its own mic and every mic it
 * receives that is not muted. Scene sources, screen sound and clip tracks
 * are not voices.
 */
export function roomVoices(room: Room | null): MediaStreamTrack[] {
  if (!room) return [];
  const out: MediaStreamTrack[] = [];
  const own = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  if (own?.track && !own.isMuted) out.push(own.track.mediaStreamTrack);
  room.remoteParticipants.forEach((p) => {
    const pub = p.getTrackPublication(Track.Source.Microphone);
    if (pub?.track && pub.isSubscribed && !pub.isMuted) out.push(pub.track.mediaStreamTrack);
  });
  return out;
}
