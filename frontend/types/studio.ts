export type StudioRole = 'host' | 'guest' | 'audience';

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
  stream: MediaStream | null;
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
  signal: any;
  type: 'offer' | 'answer' | 'ice-candidate';
}
