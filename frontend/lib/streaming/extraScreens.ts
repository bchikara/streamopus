import { createLocalScreenTracks, Track, type LocalTrack, type Participant, type Room, type TrackPublication } from 'livekit-client';

/**
 * More than one screen at once (live-multi-screenshare). Pattern: Discord and
 * Zoom's multi-share (each share is its own stream others can pick) and OBS
 * (each capture its own source). A person's first share is the ordinary one
 * (source ScreenShare, LiveKit's default name), so nothing that reads "the
 * screen" changes. A second and third are published with the same sources
 * under the names `screen:2` / `screen:3` (+ `:audio`), recorded as their own
 * streams `screen2` / `screen3` through the same segment path as `screen`,
 * and placed in scenes by order ("Second shared screen").
 */

/** Screens one person may share at once, the ordinary one included. */
export const MAX_SCREENS_PER_PERSON = 3;

export const extraScreenName = (n: number): string => `screen:${n}`;
/** 2 or 3 for an extra share's track name; null for the ordinary share or anything else. */
export function extraScreenNumber(name: string | undefined): number | null {
  const m = /^screen:([2-9])(?::audio)?$/.exec(name ?? '');
  return m ? Number(m[1]) : null;
}

/** Order of a person's screen shares: the ordinary one first, then 2, 3. Pure, for checks. */
export function orderScreens<T extends { name?: string }>(pubs: T[]): T[] {
  return [...pubs].sort((a, b) => (extraScreenNumber(a.name) ?? 1) - (extraScreenNumber(b.name) ?? 1));
}

/** Every screen share video publication of a participant, ordinary first. */
export function screenVideoPubs<P extends TrackPublication>(participant: Pick<Participant, 'trackPublications'>): P[] {
  const pubs = Array.from(participant.trackPublications.values()).filter((p) => p.source === Track.Source.ScreenShare) as P[];
  return orderScreens(pubs.map((p) => ({ name: p.trackName, p }))).map((x) => x.p);
}

/** The ordinary share's publication (never an extra one, whichever LiveKit lists first). */
export function primaryScreenPub<P extends TrackPublication>(participant: Pick<Participant, 'trackPublications'>, source = Track.Source.ScreenShare): P | undefined {
  return (Array.from(participant.trackPublications.values()) as P[]).find((p) => p.source === source && extraScreenNumber(p.trackName) === null);
}

/** Every screen-share sound publication of a participant (the ordinary one and the extras'). */
export function screenAudioPubs<P extends TrackPublication>(participant: Pick<Participant, 'trackPublications'>): P[] {
  return (Array.from(participant.trackPublications.values()) as P[]).filter((p) => p.source === Track.Source.ScreenShareAudio);
}

/**
 * Publishes one more screen as share `n` (2 or 3). `onEnded` runs when the
 * browser's own "Stop sharing" ends it. Returns the stream to record.
 */
export async function publishExtraScreen(room: Room, n: number, onEnded: () => void): Promise<MediaStream> {
  const tracks = await createLocalScreenTracks({ audio: true });
  for (const t of tracks) {
    const audio = t.kind === Track.Kind.Audio;
    await room.localParticipant.publishTrack(t, { name: audio ? `${extraScreenName(n)}:audio` : extraScreenName(n), source: audio ? Track.Source.ScreenShareAudio : Track.Source.ScreenShare });
  }
  const video = tracks.find((t) => t.kind === Track.Kind.Video)?.mediaStreamTrack;
  if (video) video.addEventListener('ended', () => onEnded(), { once: true });
  return new MediaStream(tracks.map((t) => t.mediaStreamTrack));
}

/** Stops and unpublishes share `n`. */
export async function unpublishExtraScreen(room: Room, n: number): Promise<void> {
  const mine = Array.from(room.localParticipant.trackPublications.values()).filter((p) => extraScreenNumber(p.trackName) === n);
  for (const pub of mine) if (pub.track) await room.localParticipant.unpublishTrack(pub.track as LocalTrack, true);
}
