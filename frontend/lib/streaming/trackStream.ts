/**
 * One MediaStream per remote track, reused for as long as the track lives.
 * LiveKit hands out tracks; the studio and the stream renderer wrap each in a
 * MediaStream for <video>/<audio> and Web Audio. A fresh wrapper on every room
 * event (someone starts or stops speaking fires several a second) made every
 * tile reattach its video, every audio element restart, and every level meter
 * rebuild its analyser, although nothing about the track had changed.
 * Callers must not add or remove tracks on the returned stream.
 */

const wrappers = new WeakMap<MediaStreamTrack, MediaStream>();

export function streamForTrack(track: MediaStreamTrack): MediaStream {
  const cached = wrappers.get(track);
  if (cached) {
    const tracks = cached.getTracks();
    if (tracks.length === 1 && tracks[0] === track) return cached;
  }
  const stream = new MediaStream([track]);
  wrappers.set(track, stream);
  return stream;
}

/**
 * The stream it was given when that holds exactly these tracks, else a new one. Your own tiles: muting the
 * mic (track.enabled, same tracks) rebuilt the camera's MediaStream, and every <video> showing it reloaded
 * its picture, a black flash per toggle (owner bug 2026-12-20, e2e/studio-mute-independent.spec.ts).
 */
export function keepStream(previous: MediaStream | undefined, tracks: MediaStreamTrack[]): MediaStream {
  const now = previous?.getTracks();
  if (previous && now && now.length === tracks.length && tracks.every((t) => now.includes(t))) return previous;
  return new MediaStream(tracks);
}

interface Comparable {
  name: string; role: string | null; photo: string | null;
  cameraStream: MediaStream | null; screenStream: MediaStream | null; audioStream: MediaStream | null;
  extraScreens?: MediaStream[];
  isCameraEnabled: boolean; isMicEnabled: boolean;
}

/**
 * Same picture, sound, name and mute state: nothing the studio shows changed.
 * Speaking and connection quality are left out (the studio does not read
 * speaking from here; quality has its own callback), so a speaking change
 * alone does not touch React state.
 */
export function sameParticipantView(a: Comparable | undefined, b: Comparable): boolean {
  if (!a) return false;
  return a.name === b.name && a.role === b.role && a.photo === b.photo
    && a.cameraStream === b.cameraStream && a.screenStream === b.screenStream && a.audioStream === b.audioStream
    && (a.extraScreens ?? []).length === (b.extraScreens ?? []).length && (a.extraScreens ?? []).every((s, i) => s === b.extraScreens?.[i])
    && a.isCameraEnabled === b.isCameraEnabled && a.isMicEnabled === b.isMicEnabled;
}
