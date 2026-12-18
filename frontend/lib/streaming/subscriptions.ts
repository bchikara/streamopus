import { Track, VideoQuality, type RemoteParticipant, type RemoteTrackPublication, type Room } from 'livekit-client';
import { isMediaTrackName } from '@/lib/stage/playback';
import { ownerOfPhone } from '@/lib/phoneCamera/identity';

/**
 * Which remote tracks this browser receives (manual subscription: the room
 * connects with autoSubscribe off). Split out of LiveKitManager.
 *
 * The policy answers per track. A show's backstage rules (lib/studio/routing.ts)
 * answer true or false. A large meeting (lib/meeting/large/plan.ts) also names
 * a simulcast layer for video, applied with setVideoQuality and an explicit
 * setEnabled(true): the studio draws MediaStreams in its own <video>
 * elements, never track.attach(), so LiveKit's adaptive stream cannot see
 * which tiles are on screen and the meeting says so itself.
 */

export type VideoLayer = 'high' | 'medium' | 'low';
export type TrackSource = 'camera' | 'screen' | 'other';

/** Should this client receive `identity`'s audio or video (and for video, at which layer)? */
export type SubscriptionPolicy = (identity: string, kind: 'audio' | 'video', source: TrackSource) => boolean | VideoLayer;

const QUALITY: Record<VideoLayer, VideoQuality> = { high: VideoQuality.HIGH, medium: VideoQuality.MEDIUM, low: VideoQuality.LOW };

function sourceOf(pub: RemoteTrackPublication): TrackSource {
  if (pub.source === Track.Source.Camera || pub.source === Track.Source.Microphone) return 'camera';
  if (pub.source === Track.Source.ScreenShare || pub.source === Track.Source.ScreenShareAudio) return 'screen';
  return 'other';
}

export class SubscriptionControl {
  /**
   * Nothing is received until a policy is set, so a backstage guest is never
   * heard by accident while the stage state is still arriving.
   */
  private policy: SubscriptionPolicy | null = null;
  private sourceFeed: string | null = null;

  constructor(private readonly room: Room, private readonly me: () => string | undefined) {}

  setPolicy(policy: SubscriptionPolicy): void {
    this.policy = policy;
    this.applyAll();
  }

  /** Scene sources (`src:` tracks): only their pictures, only from this person, only while a program view needs them. */
  setSceneSourceFeed(identity: string | null): void {
    if (this.sourceFeed !== identity) { this.sourceFeed = identity; this.applyAll(); }
  }

  applyAll(): void {
    this.room.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => this.applyTo(p, pub)));
  }

  applyTo(participant: RemoteParticipant, pub: RemoteTrackPublication): void {
    const kind = pub.kind === Track.Kind.Audio ? 'audio' : 'video';
    // A phone camera (lib/phoneCamera): its picture, when this client may see its owner's (or it is my own phone).
    const phoneOf = ownerOfPhone(participant.identity);
    if (phoneOf) {
      const mine = phoneOf === this.me();
      const wantPhone = kind === 'video' && (mine || (this.policy ? this.policy(phoneOf, 'video', 'camera') !== false : false));
      if (pub.isDesired !== wantPhone) pub.setSubscribed(wantPhone);
      return;
    }
    // A clip's room track (lib/stage/playback.ts) is for everyone in the studio, whatever the talk rules say about its sender.
    const answer: boolean | VideoLayer = isMediaTrackName(pub.trackName) ? true : pub.trackName.startsWith('src:')
      ? kind === 'video' && this.sourceFeed === participant.identity
      : (this.policy ? this.policy(participant.identity, kind, sourceOf(pub)) : false);
    const want = answer !== false;
    if (pub.isDesired !== want) pub.setSubscribed(want);
    if (want && kind === 'video' && typeof answer === 'string') {
      pub.setEnabled(true);
      pub.setVideoQuality(QUALITY[answer]);
    }
  }
}

/** What this browser receives right now, for the meeting's numbers and the load test. */
export function receiving(room: Room): { video: number; audio: number; publishers: number } {
  let video = 0;
  let audio = 0;
  let publishers = 0;
  room.remoteParticipants.forEach((p) => {
    if (p.trackPublications.size > 0) publishers++;
    p.trackPublications.forEach((pub) => {
      if (!pub.isSubscribed) return;
      if (pub.kind === Track.Kind.Audio) audio++; else video++;
    });
  });
  return { video, audio, publishers };
}
