// Media device and effect types for MediaSettingsContext
import type { CameraLooks } from '@/lib/video/cameraLook';

export interface ChromaSettings {
  /** key colour as 0..1 rgb; defaults to green */
  keyColor?: [number, number, number];
  similarity?: number; // tolerance 0..1
  smoothness?: number; // edge feather 0..1
  spill?: number;      // spill suppression 0..1
  backgroundUrl?: string | null; // composited behind the subject
}

export interface VideoEffect {
  type: 'blur' | 'background' | 'chroma';
  value: string | null;
  /** present only when type === 'chroma' (green-screen params) */
  chroma?: ChromaSettings;
}

export type VideoQualityPreset = '720p' | '1080p' | '4k';

export interface MediaSettings {
  selectedCamera: string | null;
  selectedMicrophone: string | null;
  selectedSpeaker: string | null;
  cameraEnabled: boolean;
  microphoneEnabled: boolean;
  usingHeadphones: boolean;
  videoEffect: VideoEffect | null;
  videoQuality: VideoQualityPreset;
  /** Colour, look and touch up per camera on this device (lib/video/cameraLook.ts). */
  cameraLooks?: CameraLooks;
}
