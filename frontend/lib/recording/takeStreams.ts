import type { StreamType } from '@/types/recording';

/**
 * What one person records for a take, from what they have switched on.
 *
 * Normal take: the camera stream (it carries the mic too), or just the mic
 * when the camera is off, plus a shared screen.
 *
 * Audio-only take: the mic and nothing else. The camera may stay on so people
 * can see each other, and a screen may be shared, but neither is recorded.
 * A muted mic is still recorded (as silence until it is unmuted), so nobody
 * drops out of the take by starting muted.
 *
 * The host also records Cue's music (soundboard, clips played into the show) as its own
 * 'music' stream, so the saved voices never carry it (backend utils/musicFilter.ts).
 */

export interface LocalMedia {
  isCameraOn: boolean;
  isMicOn: boolean;
  localStream: MediaStream | null;
  localMicStream: MediaStream | null;
  localScreenStream?: MediaStream | null;
  /** Second and third screens shared at once (hooks/useExtraScreens.ts): recorded as `screen2`, `screen3`. */
  localExtraScreens?: MediaStream[];
  /** The host's music bus (lib/audio/musicBus.ts): Cue's music on its own track. Host only; absent for everyone else. */
  music?: MediaStream | null;
}

export type TakeStreams = Partial<Record<StreamType, MediaStream>>;

const live = (t: MediaStreamTrack) => t.readyState === 'live';

function micOnly(media: LocalMedia): MediaStream | null {
  if (media.localMicStream?.getAudioTracks().some(live)) return media.localMicStream;
  // No separate mic stream yet: take the mic out of the camera stream, leaving the picture behind.
  const track = media.localStream?.getAudioTracks().find(live);
  return track ? new MediaStream([track]) : null;
}

export function pickTakeStreams(media: LocalMedia, opts: { audioOnly: boolean; withScreen: boolean }): TakeStreams {
  const streams: TakeStreams = {};
  if (opts.audioOnly) {
    const mic = micOnly(media);
    if (mic) streams.audio = mic;
    return withMusic(streams, media);
  }
  if (media.isCameraOn && media.localStream && media.localStream.getVideoTracks().some((t) => t.enabled)) {
    // localStream from LiveKit already includes the mic, so this is camera plus sound.
    streams.camera = media.localStream;
  } else if (media.isMicOn && media.localMicStream && media.localMicStream.getAudioTracks().some((t) => t.enabled)) {
    streams.audio = media.localMicStream;
  }
  if (opts.withScreen && media.localScreenStream) streams.screen = media.localScreenStream;
  // Each extra screen is its own stream through the same segment path as `screen` (live-multi-screenshare).
  if (opts.withScreen) (media.localExtraScreens ?? []).filter((s) => s.getVideoTracks().some(live)).slice(0, 2).forEach((s, i) => { streams[i ? 'screen3' : 'screen2'] = s; });
  return withMusic(streams, media);
}

/** Music is recorded next to a person's own streams, never alone (a take needs a camera or mic first). */
function withMusic(streams: TakeStreams, media: LocalMedia): TakeStreams {
  if (!Object.keys(streams).length || !media.music?.getAudioTracks().some(live)) return streams;
  return { ...streams, music: media.music };
}
