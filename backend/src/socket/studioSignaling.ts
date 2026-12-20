import { Server, Socket } from 'socket.io';
import SessionStateService from '../services/SessionStateService';
import { logger } from '../utils/logger';
import { isOverlaySocket } from './overlaySocket';
import { isAudienceSocket } from './audienceSocket';
import { isReviewSocket } from './reviewSocket';
import { registerSessionHandlers } from './handlers/sessionHandlers';
import { registerRecordingHandlers } from './handlers/recordingHandlers';
import { registerTakeControlHandlers } from './handlers/takeControlHandlers';
import { registerMarkerHandlers } from './handlers/markerHandlers';
import { registerParticipantHandlers } from './handlers/participantHandlers';
import { registerMediaStateHandlers } from './handlers/mediaStateHandlers';
import { registerPlaybackHandlers } from './handlers/playbackHandlers';
import { registerAudioHandlers } from './handlers/audioHandlers';
import { registerMixHandlers } from './handlers/mixHandlers';
import { registerLiveAudioHandlers } from './handlers/liveAudioHandlers';
import { registerRecordSelectHandlers } from './handlers/recordSelectHandlers';
import { registerChatHandlers } from './handlers/chatHandlers';
import { registerStageHandlers } from './handlers/stageHandlers';
import { registerLiveSourceHandlers } from './handlers/liveSourceHandlers';
import { registerModerationHandlers } from './handlers/moderationHandlers';
import { registerTalkbackHandlers } from './handlers/talkbackHandlers';
import { registerNextSceneHandlers } from './handlers/nextSceneHandlers';
import { registerCueHandlers } from './handlers/cueHandlers';
import { registerPrompterHandlers } from './handlers/prompterHandlers';
import { registerInteractHandlers } from './handlers/interactHandlers';
import { registerAttendeeHandlers } from './handlers/attendeeHandlers';
import { registerPresenterHandlers } from './handlers/presenterHandlers';
import { registerWhiteboardHandlers } from './handlers/whiteboardHandlers';
import { registerBreakoutHandlers } from './handlers/breakoutHandlers';
import { registerAssistantHandlers } from './handlers/assistantHandlers';
import { registerStreamChatHandlers } from './handlers/streamChatHandlers';
import { registerCommentWatchHandlers } from './handlers/commentWatchHandlers';
import { registerEditRoomHandlers } from './handlers/editRoomHandlers';
import { listenForCrewChanges } from '../services/crewRoom';

export function initializeStudioSignaling(io: Server): void {
  // A role change or removal on another instance drops this instance's cached role (services/crewRoom.ts).
  listenForCrewChanges(io);
  io.on('connection', (socket: Socket) => {
    // Overlay link pages only listen (socket/overlaySocket.ts): no studio handlers.
    if (isOverlaySocket(socket) || isAudienceSocket(socket) || isReviewSocket(socket)) return;
    logger.debug('Studio client connected', { socketId: socket.id });

    registerSessionHandlers(io, socket);
    registerRecordingHandlers(io, socket);
    registerTakeControlHandlers(io, socket);
    registerMarkerHandlers(io, socket);
    registerParticipantHandlers(io, socket);
    registerMediaStateHandlers(io, socket);
    registerPlaybackHandlers(io, socket);
    registerAudioHandlers(io, socket);
    registerMixHandlers(io, socket);
    registerLiveAudioHandlers(io, socket);
    registerRecordSelectHandlers(io, socket);
    registerChatHandlers(io, socket);
    registerStageHandlers(io, socket);
    registerLiveSourceHandlers(io, socket);
    registerModerationHandlers(io, socket);
    registerTalkbackHandlers(io, socket);
    registerNextSceneHandlers(io, socket);
    registerCueHandlers(io, socket);
    registerPrompterHandlers(io, socket);
    registerInteractHandlers(io, socket);
    registerAttendeeHandlers(io, socket);
    registerPresenterHandlers(io, socket);
    registerWhiteboardHandlers(io, socket);
    registerBreakoutHandlers(io, socket);
    registerAssistantHandlers(io, socket);
    registerStreamChatHandlers(io, socket);
    registerEditRoomHandlers(io, socket);
    registerCommentWatchHandlers(io, socket);
  });

  logger.info('Studio signaling handlers initialized');
}

export async function getStudioParticipants(sessionId: string) {
  try {
    const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
    return activeParticipants
      .filter(p => p.socketId)
      .map(p => ({
        socketId: p.socketId!,
        userId: p.userId?.toString() || '',
        userName: p.name,
        role: p.role,
        isCameraOn: p.isCameraOn,
        isMicOn: p.isMicOn,
        joinedAt: p.joinedAt.getTime(),
      }));
  } catch (error) {
    logger.error('Error getting studio participants', { sessionId, error: (error as Error).message });
    return [];
  }
}

export async function getActiveStudios(): Promise<string[]> {
  return [];
}
