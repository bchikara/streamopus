/**
 * Studio socket event contract.
 *
 * Single source of truth for the shape of messages exchanged between the browser
 * and backend/src/socket/handlers/. The frontend listens for ServerToClient
 * events and emits ClientToServer events; keep this file in lockstep with the
 * backend handlers.
 *
 * Identity convention: every event that identifies a participant carries
 * `userId` (stable across socket reconnects and page refreshes). `socketId` and
 * `participantId` (Mongo _id) are also included by some events for diagnostics
 * but should not be used as map keys.
 */

export type StudioRole = 'host' | 'producer' | 'guest';

export type RecordingQualityHint = {
  videoQuality: string;
  audioQuality: string;
};

export interface ParticipantDescriptor {
  socketId: string;
  participantId: string;
  userId: string;
  userName: string;
  role: StudioRole;
  isCameraOn: boolean;
  isMicOn: boolean;
  isScreenSharing: boolean;
  additionalSources?: unknown[];
  joinedAt: number;
}

export interface SessionStatePayload {
  sessionId: string;
  state: {
    status: 'scheduled' | 'waiting' | 'active' | 'ended' | 'cancelled';
    startedAt?: Date | string;
    endedAt?: Date | string;
  };
  isSessionActive?: boolean;
  canRejoin?: boolean;
  reason?: string;
  participant?: {
    _id: string;
    name: string;
    role: StudioRole;
    status: 'waiting_room' | 'connected' | 'disconnected' | 'left';
    isCameraOn: boolean;
    isMicOn: boolean;
  };
}

export interface JoinRequestPayload {
  socketId: string;
  userId: string;
  userName: string;
  role: 'guest' | 'producer';
}

export interface ParticipantMediaStatePayload {
  socketId: string;
  participantId: string;
  userId?: string;
  isCameraOn?: boolean;
  isMicOn?: boolean;
  hasRaisedHand?: boolean;
}

export interface ScreenShareStatePayload {
  socketId: string;
  participantId: string;
  userId?: string;
  userName?: string;
}

export interface ReactionPayload {
  socketId: string;
  participantId: string;
  userId?: string;
  userName: string;
  emoji: string;
}

export interface ParticipantLeftPayload {
  socketId: string;
  participantId: string;
  userId?: string;
  isPermanent: boolean;
}

export interface ParticipantTimeoutPayload {
  socketId: string;
  participantId: string;
  userId: string;
}

export interface RecordingStartedPayload {
  sessionId: string;
  recordingId: string;
  recordingStartTime?: number;
  sessionStartTime?: number;
  recommendedQuality?: RecordingQualityHint;
  /** The take records mics only (audio-only mode). Set by the server from the session. */
  audioOnly?: boolean;
}

export interface RecordingStoppedPayload {
  sessionId: string;
  recordingEndTime?: number;
  recordingId: string;
}

/** Events the server emits to clients. */
export interface ServerToClientEvents {
  'session-state': (payload: SessionStatePayload) => void;
  'session-started': (payload: { sessionId: string }) => void;
  'session-ended': (payload: { sessionId: string; reason?: 'host-ended' | 'host-left' }) => void;
  /** The host dropped out; the show waits for them until endsAt (backend services/hostPresence.ts). */
  'host-away': (payload: { sessionId: string; endsAt: number }) => void;
  'host-back': (payload: { sessionId: string }) => void;

  'existing-participants': (payload: ParticipantDescriptor[]) => void;
  'participant-joined': (payload: ParticipantDescriptor) => void;
  'participant-left': (payload: ParticipantLeftPayload) => void;
  'participant-reconnecting': (payload: { socketId: string; userId?: string; userName?: string }) => void;
  'participant-timeout-removed': (payload: ParticipantTimeoutPayload) => void;

  'participant-camera-changed': (payload: ParticipantMediaStatePayload) => void;
  'participant-mic-changed': (payload: ParticipantMediaStatePayload) => void;
  'participant-raise-hand-changed': (payload: ParticipantMediaStatePayload) => void;
  'participant-screen-share-started': (payload: ScreenShareStatePayload) => void;
  'participant-screen-share-stopped': (payload: ScreenShareStatePayload) => void;
  'participant-reaction': (payload: ReactionPayload) => void;

  'join-request': (payload: JoinRequestPayload) => void;
  'join-request-removed': (payload: { socketId: string }) => void;
  'join-approved': (payload: { sessionId: string }) => void;
  'join-rejected': (payload: { sessionId: string; reason?: string }) => void;
  'join-error': (payload: { sessionId: string; error: string }) => void;

  'recording-started': (payload: RecordingStartedPayload) => void;
  'recording-stopped': (payload: RecordingStoppedPayload) => void;
  'recording-already-active': (payload: { sessionId: string; recordingStartTime?: number }) => void;
  'recording-state-sync': (payload: {
    sessionId: string;
    recordingInProgress: boolean;
    recordingStartTime: number | null;
    sessionStartTime: number;
    recordingId: string | null;
    participantJoinTime: number;
    recommendedQuality: RecordingQualityHint;
    audioOnly?: boolean;
  }) => void;
  'recording-mode': (payload: { sessionId: string; audioOnly: boolean }) => void;
}

/** Events the client emits to the server. */
export interface ClientToServerEvents {
  'request-join-studio': (payload: {
    sessionId: string;
    userId: string;
    userName: string;
    role: 'guest' | 'producer';
  }) => void;
  'approve-join-request': (payload: { sessionId: string; socketId: string }) => void;
  'reject-join-request': (payload: { sessionId: string; socketId: string }) => void;
  'check-session-state': (payload: { sessionId: string; userId: string }) => void;

  'start-session': (sessionId: string) => void;
  'end-session': (sessionId: string) => void;

  'camera-state-changed': (payload: { sessionId: string; isCameraOn: boolean }) => void;
  'mic-state-changed': (payload: { sessionId: string; isMicOn: boolean }) => void;
  'raise-hand-changed': (payload: { sessionId: string; hasRaisedHand: boolean }) => void;
  'send-reaction': (payload: { sessionId: string; emoji: string }) => void;
  'screen-share-started': (payload: { sessionId: string | null }) => void;
  'screen-share-stopped': (payload: { sessionId: string | null }) => void;

  'start-recording': (payload: {
    sessionId: string;
    recordingId: string;
    recommendedQuality: RecordingQualityHint;
  }) => void;
  'stop-recording': (payload: { sessionId: string; recordingId: string }) => void;
  'query-recording-state': (payload: { sessionId: string }) => void;

  'leave-studio': (sessionId: string) => void;
  'browser-close': (payload: { sessionId: string; userId?: string }) => void;
}
