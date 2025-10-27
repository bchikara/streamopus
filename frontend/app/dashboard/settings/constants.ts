import { StudioSettings } from './types';

export const INITIAL_STUDIO_SETTINGS: StudioSettings = {
  studioName: 'Vipul Chikara\'s Studio',
  lobbyWaitingRoom: false,
  recordingMode: 'video-audio',
  autoVolumeControl: true,
  noiseReduction: false,
  audioSampleRate: '44.1',
  videoResolution: 'standard',
  frameRate: '24',
  countdownTimer: true,
  autoStartRecording: false,
  pauseUploads: false,
  streamingResolution: '720p',
  hideWatermark: false,
  publicChat: true,
  audienceCount: true,
  studioReactions: true,
};

export const STREAMING_PLATFORMS = [
  { name: 'YouTube', color: 'bg-red-600', icon: '▶' },
  { name: 'Facebook', color: 'bg-blue-600', icon: 'f' },
  { name: 'LinkedIn', color: 'bg-blue-700', icon: 'in' },
  { name: 'X (Twitter)', color: 'bg-black border border-white/20', icon: 'X' },
  { name: 'Twitch', color: 'bg-purple-600', icon: '▷' },
  { name: 'TikTok', color: 'bg-black border border-white/20', icon: '♪' },
] as const;
