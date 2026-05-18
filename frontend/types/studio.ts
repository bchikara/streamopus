export type StudioRole = 'host' | 'producer' | 'guest' | 'audience';

export type LayoutType =
  | 'grid-2x2'
  | 'grid-3x3'
  | 'spotlight'
  | 'sidebar'
  | 'pip';

export type ConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'timeout'
  | 'removed';

export type ConnectionQuality = 'excellent' | 'good' | 'poor' | 'disconnected';

export type ParticipantConnectionState =
  | 'connected'
  | 'reconnecting'
  | 'removed';

export interface Participant {
  socketId: string;
  userId: string;
  userName: string;
  role: StudioRole;
  stream: MediaStream | null;
  screenStream: MediaStream | null;
  isScreenSharing: boolean;
  isCameraOn: boolean;
  isMicOn: boolean;
  isHandRaised: boolean;
  audioLevel: number;
}

export interface StudioSettings {
  layout: LayoutType;
  recordingMode: 'individual' | 'composite';
  quality: '720p' | '1080p' | '4K';
}

export interface WebRTCSignal {
  from: string;
  to?: string;
  signal: RTCSessionDescriptionInit | RTCIceCandidateInit;
  type: 'offer' | 'answer' | 'ice-candidate';
}

export type { ChatMessage } from './chat';

export type ScreenShareState = 'idle' | 'requesting' | 'active' | 'stopping';

export interface ScreenShareInfo {
  userId: string;
  userName: string;
  socketId: string;
  startedAt: number;
}
