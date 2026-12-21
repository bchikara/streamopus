import Session, { ISession } from '../models/Session';
import Participant, { IParticipant } from '../models/Participant';
import { logger } from '../utils/logger';
import { persistInteract } from './interactStore';
import { persistBoard } from './whiteboardStore';
import { endAnnotations } from './annotationStore';
import { forgetMirror } from './stageMirrorStore';

export class SessionStateService {
  async updateSessionStatus(
    sessionId: string,
    status: ISession['status'],
    additionalData?: Partial<ISession>
  ): Promise<ISession> {
    const update: Record<string, unknown> = { status, ...additionalData };

    // The run starts when the session goes live, not again when the host rejoins it mid-show (a refresh): the
    // recap (services/recap/recapParts.ts) and idle close (sessionIdle.ts) read this run's takes from here.
    if (status === 'active' && !additionalData?.startedAt) {
      const current = await Session.findById(sessionId).select('status startedAt').lean<{ status?: string; startedAt?: Date }>();
      if (!(current?.status === 'active' && current.startedAt)) update.startedAt = new Date();
    }
    if (status === 'ended' && !additionalData?.endedAt) update.endedAt = new Date();

    const session = await Session.findByIdAndUpdate(sessionId, update, { new: true });
    if (!session) throw new Error('Session not found');

    logger.debug(`[SessionState] Session ${sessionId} status → ${status}`);
    // Polls and questions are kept for the export after the show.
    if (status === 'ended') void persistInteract(sessionId);
    // The whiteboard's pages go to the Library with the session.
    if (status === 'ended') void persistBoard(sessionId);
    // Drawn marks and the Keep setting end with the session, so they never reappear in the next show.
    if (status === 'ended') endAnnotations(sessionId);
    // The room's last mirrored stage (services/stageMirrorStore.ts) is not kept past the session.
    if (status === 'ended') void forgetMirror(sessionId).catch((e: Error) => logger.debug('Stage mirror not forgotten', { sessionId, error: e.message }));
    // YouTube broadcasts Cue opened by signing in end with the session (loaded late: the social layer imports sessions).
    // Phone cameras end with the session (services/phoneCamera.ts; loaded late, it reads sessions).
    if (status === 'ended') {
      void import('./phoneCamera')
        .then((m) => m.revokeCameras({ sessionId }, 'ended'))
        .catch((e: Error) => logger.warn('Phone cameras not turned off with the session', { sessionId, error: e.message }));
    }
    if (status === 'ended') {
      void import('./social/liveConnect')
        .then((m) => m.endBroadcastsOf(sessionId))
        .catch((e: Error) => logger.warn('Signed-in broadcasts not ended with the session', { sessionId, error: e.message }));
    }
    return session;
  }

  async addParticipant(
    sessionId: string,
    userId: string,
    data: {
      name: string;
      email?: string;
      role: 'host' | 'producer' | 'guest';
      socketId: string;
      deviceInfo?: IParticipant['deviceInfo'];
      isMicOn?: boolean;
      isCameraOn?: boolean;
      isScreenSharing?: boolean;
    }
  ): Promise<IParticipant> {
    let participant = await Participant.findOne({ sessionId, userId, status: { $ne: 'left' } });

    if (participant) {
      participant.status = data.role === 'host' ? 'connected' : 'waiting_room';
      participant.socketId = data.socketId;
      participant.name = data.name;
      participant.email = data.email || participant.email;
      participant.role = data.role;
      participant.deviceInfo = data.deviceInfo || participant.deviceInfo;

      if (data.isMicOn !== undefined) participant.isMicOn = data.isMicOn;
      if (data.isCameraOn !== undefined) participant.isCameraOn = data.isCameraOn;
      if (data.isScreenSharing !== undefined) participant.isScreenSharing = data.isScreenSharing;

      await participant.save();
      logger.debug(`[SessionState] Participant ${data.name} rejoined`);
    } else {
      participant = await Participant.create({
        sessionId, userId,
        name: data.name, email: data.email, role: data.role, socketId: data.socketId,
        status: data.role === 'host' ? 'connected' : 'waiting_room',
        deviceInfo: data.deviceInfo,
        joinedAt: new Date(),
        isCameraOn: data.isCameraOn ?? true,
        isMicOn: data.isMicOn ?? true,
        isScreenSharing: data.isScreenSharing ?? false,
        isHandRaised: false,
        connectionQuality: 'good',
      });
      logger.debug(`[SessionState] New participant ${data.name}`);
    }

    await Session.findByIdAndUpdate(sessionId, {
      $addToSet: { participants: { userId, socketId: data.socketId, role: data.role, isCameraOn: true, isMicOn: true } },
    });

    return participant;
  }

  async updateParticipantStatus(
    participantId: string,
    status: IParticipant['status'],
    additionalData?: Partial<IParticipant>
  ): Promise<IParticipant> {
    const update: Record<string, unknown> = { status, ...additionalData };

    if (status === 'connected') update.approvedAt = new Date();
    if (status === 'left') { update.leftAt = new Date(); update.socketId = undefined; update.streamKey = undefined; }

    const participant = await Participant.findByIdAndUpdate(participantId, update, { new: true });
    if (!participant) throw new Error('Participant not found');

    logger.debug(`[SessionState] Participant ${participant.name} status → ${status}`);
    return participant;
  }

  async updateParticipantBySocket(socketId: string, update: Partial<IParticipant>): Promise<IParticipant | null> {
    return Participant.findOneAndUpdate({ socketId }, update, { new: true });
  }

  async addStream(
    participantId: string,
    streamData: { streamKey: string; rtmpUrl?: string; hlsUrl: string }
  ): Promise<void> {
    const participant = await Participant.findByIdAndUpdate(
      participantId,
      { streamKey: streamData.streamKey, rtmpUrl: streamData.rtmpUrl, hlsUrl: streamData.hlsUrl },
      { new: true }
    );
    if (!participant) throw new Error('Participant not found');

    await Session.findByIdAndUpdate(participant.sessionId, {
      $addToSet: { activeStreams: { userId: participant.userId, streamKey: streamData.streamKey, hlsUrl: streamData.hlsUrl, startedAt: new Date() } },
    });

    logger.debug(`[SessionState] Stream added for ${participant.name}: ${streamData.streamKey}`);
  }

  async removeStream(participantId: string): Promise<void> {
    const participant = await Participant.findById(participantId);
    if (!participant?.streamKey) return;

    const streamKey = participant.streamKey;
    participant.streamKey = undefined;
    participant.rtmpUrl = undefined;
    participant.hlsUrl = undefined;
    await participant.save();

    await Session.findByIdAndUpdate(participant.sessionId, { $pull: { activeStreams: { streamKey } } });
    logger.debug(`[SessionState] Stream removed for ${participant.name}`);
  }

  async handleDisconnect(socketId: string): Promise<void> {
    const participant = await Participant.findOne({ socketId });
    if (!participant) return;

    participant.status = 'disconnected';
    participant.socketId = undefined;
    // Clear media state — streams are destroyed on disconnect and must not be re-used on rejoin
    participant.isScreenSharing = false;
    participant.additionalSources = [];
    await participant.save();

    await Session.findByIdAndUpdate(participant.sessionId, { $pull: { participants: { socketId } } });
    await this.removeStream(String(participant._id));

    logger.debug(`[SessionState] Participant ${participant.name} disconnected`);
  }

  async canUserRejoin(sessionId: string, userId: string): Promise<{
    canRejoin: boolean; reason?: string; participant?: IParticipant;
  }> {
    const session = await Session.findById(sessionId);
    if (!session) return { canRejoin: false, reason: 'Session not found' };
    if (session.status === 'ended' || session.status === 'cancelled') return { canRejoin: false, reason: 'Session has ended' };

    const participant = await Participant.findOne({ sessionId, userId });
    if (!participant) return { canRejoin: true };
    if (participant.status === 'left') return { canRejoin: false, reason: 'You left the session' };

    return { canRejoin: true, participant };
  }

  async getSessionWithParticipants(sessionId: string): Promise<{ session: ISession; participants: IParticipant[] }> {
    const session = await Session.findById(sessionId);
    if (!session) throw new Error('Session not found');
    const participants = await Participant.find({ sessionId, status: { $ne: 'left' } });
    return { session, participants };
  }

  async getActiveParticipants(sessionId: string): Promise<IParticipant[]> {
    return Participant.find({ sessionId, status: { $in: ['connected', 'waiting_room'] } });
  }

  async updateMediaState(
    participantId: string,
    state: { isCameraOn?: boolean; isMicOn?: boolean; isScreenSharing?: boolean }
  ): Promise<void> {
    await Participant.findByIdAndUpdate(participantId, state);
  }

  async updateConnectionQuality(participantId: string, quality: IParticipant['connectionQuality']): Promise<void> {
    await Participant.findByIdAndUpdate(participantId, { connectionQuality: quality });
  }

  async getParticipantBySocket(socketId: string): Promise<IParticipant | null> {
    // Lazy import to avoid circular dependency — sharedState imports nothing from services
    const { socketToParticipant } = await import('../socket/handlers/sharedState');
    const participantId = socketToParticipant.get(socketId);
    if (participantId) return Participant.findById(participantId);

    // Fallback: map miss after server restart — query by socketId and repopulate map
    const participant = await Participant.findOne({ socketId });
    if (participant) socketToParticipant.set(socketId, String(participant._id));
    return participant;
  }

  async getParticipant(sessionId: string, userId: string): Promise<IParticipant | null> {
    return Participant.findOne({ sessionId, userId, status: { $ne: 'left' } });
  }

  async getParticipantByUserId(sessionId: string, userId: string): Promise<IParticipant | null> {
    return this.getParticipant(sessionId, userId);
  }

  /**
   * Marks someone who never came back as left, in one write that only applies while they are still
   * 'disconnected'. A rejoin during the grace sets them 'connected' (or 'waiting_room') with a new socket, so a
   * timer that was already running when the rejoin landed changes nothing (it used to read the old status, then
   * mark the rejoined person left and tell their new tab it was removed). Returns whether they were removed.
   */
  async removeParticipantAfterTimeout(participantId: string): Promise<boolean> {
    const participant = await Participant.findOneAndUpdate(
      { _id: participantId, status: 'disconnected' },
      { $set: { status: 'left', leftAt: new Date() }, $unset: { socketId: 1, streamKey: 1 } },
      { new: true },
    );
    if (!participant) return false;
    logger.debug(`[SessionState] Removed participant ${participant.name} after timeout`);
    await this.removeStream(participantId);
    return true;
  }

  async approveParticipant(participantId: string): Promise<IParticipant> {
    return this.updateParticipantStatus(participantId, 'connected', { approvedAt: new Date() });
  }

  async rejectParticipant(participantId: string): Promise<void> {
    await this.updateParticipantStatus(participantId, 'left');
  }

  async transferHost(sessionId: string, newHostParticipantId: string): Promise<void> {
    await Participant.updateMany({ sessionId, role: 'host' }, { role: 'producer' });

    const newHost = await Participant.findByIdAndUpdate(newHostParticipantId, { role: 'host' }, { new: true });
    if (!newHost) throw new Error('New host not found');

    await Session.findByIdAndUpdate(sessionId, { userId: newHost.userId });
    logger.debug(`[SessionState] Host transferred to ${newHost.name}`);
  }
}

export default new SessionStateService();
