export type StudioRole = 'host' | 'guest' | 'audience';

export type LayoutType =
  | 'grid-2x2'
  | 'grid-3x3'
  | 'spotlight'
  | 'sidebar'
  | 'pip';

// Connection states
export type ConnectionState =
  | 'connecting'    // Initial connection attempt
  | 'connected'     // Successfully connected
  | 'reconnecting'  // Lost connection, attempting to reconnect
  | 'disconnected'  // Disconnected (temporary)
  | 'timeout'       // Reconnection timeout expired
  | 'removed';      // Removed from session

export type ConnectionQuality = 'excellent' | 'good' | 'poor' | 'disconnected';

// Participant connection state
export type ParticipantConnectionState =
  | 'connected'     // Online and active
  | 'reconnecting'  // Temporarily disconnected
  | 'removed';      // Removed after timeout or intentional leave

export interface Participant {
  socketId: string;
  userId: string;
  userName: string;
  role: StudioRole;
  stream: MediaStream | null;
  screenStream: MediaStream | null; // Screen share stream
  isScreenSharing: boolean; // Is this participant sharing screen?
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

// Chat message types
export interface ChatMessage {
  id: string;
  sessionId: string;
  userId: string;
  userName: string;
  message: string;
  timestamp: number;
  isSystemMessage?: boolean;
}

// Screen share state
export type ScreenShareState = 'idle' | 'requesting' | 'active' | 'stopping';

export interface ScreenShareInfo {
  userId: string;
  userName: string;
  socketId: string;
  startedAt: number;
}
