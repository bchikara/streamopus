/** Types of the studio context (contexts/ResilientStudioContext.tsx), kept apart so the provider stays small. */
import type { Room } from 'livekit-client';
import type { BackgroundEffect } from '@/lib/streaming/LiveKitManager';
import type { DeviceNotice, LocalDevice } from '@/hooks/useLocalDevices';
import type { StudioRemoval } from '@/lib/studio/identityGuard';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type ConnectionQuality = 'excellent' | 'good' | 'fair' | 'poor' | 'disconnected';

export interface ConnectionMetrics {
  rtt: number;
  packetLoss: number;
  jitter: number;
  bandwidth: number;
  bitrate: number;
}

export interface StudioParticipant {
  socketId: string;
  userId: string;
  userName: string;
  role: 'host' | 'producer' | 'guest';
  stream: MediaStream | null;
  screenStream: MediaStream | null;
  /** Their second and third screens shared at once (lib/streaming/extraScreens.ts). */
  extraScreens?: MediaStream[];
  mediaStream?: MediaStream | null;
  isCameraOn: boolean;
  isMicOn: boolean;
  hasRaisedHand: boolean;
  isScreenSharing: boolean;
  connectionState: string;
  reconnectingSince?: number;
  connectionQuality?: ConnectionQuality;
  /** Photo shown on their tile while the camera is off (LiveKit metadata); null for initials. */
  photo?: string | null;
}

export interface GlobalAudioSetting {
  volume: number;
  muted: boolean;
}

/**
 * The studio's state (contexts/ResilientStudioContext.tsx), read with useStudioState().
 * Participants and per-source volume are not here: they live in keyed stores
 * (contexts/studioStores.ts) so one person's change re-renders only their readers.
 */
export interface StudioState {
  sessionId: string | null;
  role: 'host' | 'producer' | 'guest';

  localStream: MediaStream | null;
  /** The camera the local recorder takes (processed, or the original with "Record my original camera"); null when the camera is off. */
  localRecordStream: MediaStream | null;
  localMicStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  /** This person's second and third screens shared at once (hooks/useExtraScreens.ts), each recorded as its own stream. */
  localExtraScreens: MediaStream[];
  /** Sharing, and fewer than three screens so far. */
  canShareAnotherScreen: boolean;
  screenStream: MediaStream | null;
  audioStream: MediaStream | null;

  isCameraOn: boolean;
  isMicOn: boolean;
  hasRaisedHand: boolean;
  isScreenSharing: boolean;
  isRecording: boolean;
  /** This browser's own recorder is capturing the room's take. */
  isLocalRecording: boolean;

  connectionState: ConnectionState;
  connectionQuality: ConnectionQuality;
  connectionMetrics: ConnectionMetrics;
  isReconnecting: boolean;
  isAutoRejoining: boolean;
  /** Set once this tab left the room for good: another account signed in here, or the studio opened elsewhere. */
  removed: StudioRemoval | null;
  reconnectAttempt: number;
  maxRetries: number;
  /** A camera or mic that stopped or could not start, with a one-click retry (hooks/useLocalDevices.ts). */
  deviceNotice: DeviceNotice | null;
  /** The last join could not reach the video server (LiveKit): the tile and the indicator say so, with Try again. */
  videoServerUnreachable: boolean;
}

/** The studio's actions, read with useStudioActions(): one object for the provider's lifetime, never a new one. */
export interface StudioActions {
  /** The live LiveKit room, for publishing scene sources (webcams, screens, extra mics). */
  getRoom: () => Room | null;
  /** Receive this person's scene-source pictures (`src:` tracks), or none with null: a producer's Stream view, a guest's What viewers see. */
  watchSceneSources: (identity: string | null) => void;
  stopStudio: (why: StudioRemoval) => void;

  joinSession: (
    sessionId: string,
    userId: string,
    userName: string,
    role: 'host' | 'producer' | 'guest',
    config?: { isCameraOn?: boolean; isMicOn?: boolean }
  ) => Promise<void>;
  leaveSession: () => void;
  /** Move this tab's video to the room lib/streaming/roomSwitch.ts names (breakout rooms), keeping its devices. */
  switchRoom: () => Promise<void>;

  toggleCamera: () => void;
  toggleMic: () => void;
  /** Reopen the camera at a recording quality ('4k', '1080p', ...) and, when given, frame rate (30 or 60). Not during a take. */
  setCaptureQuality: (quality: string, fps?: number) => Promise<void>;
  /** Use another camera or mic. Not during a take. */
  switchDevice: (kind: 'camera' | 'microphone', deviceId: string) => Promise<void>;
  retryDevice: (device: LocalDevice) => void;
  /** Try the video server again now (hooks/useAutoRejoin.ts retryNow). */
  retryConnection: () => void;
  dismissDeviceNotice: () => void;
  toggleRaiseHand: () => void;
  sendReaction: (emoji: string) => void;
  startScreenShare: () => Promise<void>;
  /** One more screen while already sharing (live-multi-screenshare). */
  shareAnotherScreen: () => Promise<void>;
  stopScreenShare: () => void;

  updateParticipantVolume: (sourceId: string, volume: number) => void;
  toggleParticipantMute: (sourceId: string) => void;

  // Media audio (music/SFX playback in session)
  startMediaAudioStream: (audioElement: HTMLAudioElement) => Promise<void>;
  stopMediaAudioStream: () => void;

  // Background processor (blur or virtual background applied to camera track at the source)
  setBackgroundEffect: (effect: BackgroundEffect) => Promise<void>;
}

/** Everything at once, as useResilientStudio() returns it (re-renders on any change; prefer the narrow hooks). */
export interface ResilientStudioContextValue extends StudioState, StudioActions {
  participants: Map<string, StudioParticipant>;
  // Audio settings (per-source volume/mute map)
  globalAudioSettings: Map<string, GlobalAudioSetting>;
}
