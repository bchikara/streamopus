import { VideoPresets, type VideoResolution } from 'livekit-client';

export type CaptureQuality = '480p' | '720p' | '1080p' | '4k';
export type CaptureFps = 30 | 60;

/**
 * The camera opens at the recording quality and rate, so each person's local
 * recording is saved at that size and frame rate (Riverside's model: record
 * locally in full quality, send the call lighter). The call's top layer is
 * capped at 2.5 Mbps and 30 fps, so a 4K or 60 fps camera does not cost 4K or
 * 60 fps upload; viewers' tiles pull the lower simulcast layers. The local
 * recorder reads the camera track itself, at its full size and rate.
 */
export const CALL_PUBLISH = {
  videoEncoding: { maxBitrate: 2_500_000, maxFramerate: 30 },
  simulcast: true,
  videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
};

const PRESETS: Record<CaptureQuality, VideoResolution> = {
  '480p': VideoPresets.h540.resolution,
  '720p': VideoPresets.h720.resolution,
  '1080p': VideoPresets.h1080.resolution,
  '4k': VideoPresets.h2160.resolution,
};

/** What to ask the camera for: the preset's size at the chosen rate (LiveKit passes frameRate as the ideal). */
export function captureResolution(quality: CaptureQuality, fps: CaptureFps = 30): VideoResolution {
  return { ...PRESETS[quality], frameRate: fps };
}
