export type StudioRole = 'host' | 'guest';

export type LayoutType =
  | 'grid-2x2'
  | 'grid-3x3'
  | 'spotlight'
  | 'sidebar'
  | 'pip';

export interface Participant {
  socketId: string;
  userId: string;
  userName: string;
  role: StudioRole;
  isCameraOn: boolean;
  isMicOn: boolean;
  isHandRaised: boolean;
  joinedAt: Date;
}

export interface StudioSession {
  id: string;
  hostId: string;
  title: string;
  type: 'podcast' | 'stream' | 'webinar' | 'meeting' | 'gaming';
  participants: Participant[];
  isRecording: boolean;
  isStreaming: boolean;
  layout: LayoutType;
  recordingMode: 'individual' | 'composite';
  startedAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
}

export interface RecordingSettings {
  mode: 'individual' | 'composite';
  quality: '720p' | '1080p' | '4K';
  audioBitrate: number; // kbps
  videoBitrate: number; // kbps
}

export interface StreamingSettings {
  platform: 'youtube' | 'twitch' | 'custom' | null;
  rtmpUrl?: string;
  streamKey?: string;
  enableHLS: boolean;
}
