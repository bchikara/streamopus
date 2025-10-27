export type SettingsTab = 'profile' | 'subscription' | 'notifications' | 'integrations' | 'language' | 'studio';
export type StudioSubTab = 'general' | 'recording' | 'live';
export type RecordingMode = 'video-audio' | 'audio-only';
export type VideoResolution = 'standard' | 'advanced';
export type StreamingResolution = '720p' | '1080p';
export type AudioSampleRate = '44.1' | '48';
export type FrameRate = '24' | '30' | '60';

export interface StudioSettings {
  studioName: string;
  lobbyWaitingRoom: boolean;
  recordingMode: RecordingMode;
  autoVolumeControl: boolean;
  noiseReduction: boolean;
  audioSampleRate: AudioSampleRate;
  videoResolution: VideoResolution;
  frameRate: FrameRate;
  countdownTimer: boolean;
  autoStartRecording: boolean;
  pauseUploads: boolean;
  streamingResolution: StreamingResolution;
  hideWatermark: boolean;
  publicChat: boolean;
  audienceCount: boolean;
  studioReactions: boolean;
}

export interface TabItem {
  id: SettingsTab;
  label: string;
  icon: React.ReactNode;
}
