// Media device and effect types for MediaSettingsContext

export interface VideoEffect {
  type: 'blur' | 'background';
  value: string | null;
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
}
