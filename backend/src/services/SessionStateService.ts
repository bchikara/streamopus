/**
 * Session State Service
 *
 * Manages session state persistently in MongoDB
 * Handles all edge cases: reload, disconnect, rejoin, etc.
 *
 * Like Zoom/Meet, this service ensures:
 * - Sessions persist across page reloads
 * - Participants can rejoin after disconnect
 * - Streams are properly tracked and cleaned up
 * - State is always consistent
 */

import Session, { ISession } from '../models/Session';
import Participant, { IParticipant } from '../models/Participant';
import mongoose from 'mongoose';

export class SessionStateService {
  /**
   * Update session status
   */
  async updateSessionStatus(
    sessionId: string,
    status: ISession['status'],
    additionalData?: Partial<ISession>
  ): Promise<ISession> {
    const update: any = { status, ...additionalData };

    if (status === 'active' && !additionalData?.startedAt) {
      update.startedAt = new Date();
    }

    if (status === 'ended' && !additionalData?.endedAt) {
      update.endedAt = new Date();
    }

    const session = await Session.findByIdAndUpdate(
      sessionId,
      update,
      { new: true }
    );

    if (!session) {
      throw new Error('Session not found');
    }

    console.log(`✅ [SessionState] Session ${sessionId} status → ${status}`);
    return session;
  }

  /**
   * Add participant to session
   * Returns existing participant if already exists (for rejoin)
   */
  async addParticipant(
    sessionId: string,
    userId: string,
    data: {
      name: string;
      email?: string;
      role: 'host' | 'producer' | 'guest';
      socketId: string;
      deviceInfo?: IParticipant['deviceInfo'];
      // Media state for rejoin synchronization
      isMicOn?: boolean;
      isCameraOn?: boolean;
      isScreenSharing?: boolean;
    }
  ): Promise<IParticipant> {
    // Check if participant already exists (rejoin case)
    let participant = await Participant.findOne({
      sessionId,
      userId,
      status: { $ne: 'left' }, // Not permanently left
    });

    if (participant) {
      // Rejoin - update status, socket, and user info (name/email/role may have changed)
      console.log(`🔄 [SessionState] Participant ${data.name} rejoining (updating name from "${participant.name}" to "${data.name}")`);

      participant.status = data.role === 'host' ? 'connected' : 'waiting_room';
      participant.socketId = data.socketId;
      participant.name = data.name; // Update name in case it changed
      participant.email = data.email || participant.email; // Update email if provided
      participant.role = data.role; // Update role in case it changed
      participant.deviceInfo = data.deviceInfo || participant.deviceInfo;

      // FIX: Update media state on rejoin to sync with client's current state
      if (data.isMicOn !== undefined) {
        participant.isMicOn = data.isMicOn;
        console.log(`🎤 [SessionState] Updated mic state on rejoin: ${data.isMicOn}`);
      }
      if (data.isCameraOn !== undefined) {
        participant.isCameraOn = data.isCameraOn;
        console.log(`📹 [SessionState] Updated camera state on rejoin: ${data.isCameraOn}`);
      }
      if (data.isScreenSharing !== undefined) {
        participant.isScreenSharing = data.isScreenSharing;
        console.log(`🖥️ [SessionState] Updated screen sharing state on rejoin: ${data.isScreenSharing}`);
      }

      await participant.save();
    } else {
      // New participant
      console.log(`➕ [SessionState] New participant ${data.name}`);

      participant = await Participant.create({
        sessionId,
        userId,
        name: data.name,
        email: data.email,
        role: data.role,
        socketId: data.socketId,
        status: data.role === 'host' ? 'connected' : 'waiting_room',
        deviceInfo: data.deviceInfo,
        joinedAt: new Date(),
        // Use provided media state or defaults for new participants
        isCameraOn: data.isCameraOn !== undefined ? data.isCameraOn : true,
        isMicOn: data.isMicOn !== undefined ? data.isMicOn : true,
        isScreenSharing: data.isScreenSharing !== undefined ? data.isScreenSharing : false,
        isHandRaised: false,
        connectionQuality: 'good',
        permissions: {
          canShareScreen: true,
          canChat: true,
          canUnmuteSelf: true,
          canEnableVideo: true,
        },
      });
    }

    // Add to session participants array (denormalized for quick access)
    await Session.findByIdAndUpdate(sessionId, {
      $addToSet: {
        participants: {
          userId,
          socketId: data.socketId,
          role: data.role,
          isCameraOn: true,
          isMicOn: true,
        },
      },
    });

    return participant;
  }

  /**
   * Update participant status
   */
  async updateParticipantStatus(
    participantId: string,
    status: IParticipant['status'],
    additionalData?: Partial<IParticipant>
  ): Promise<IParticipant> {
    const update: any = { status, ...additionalData };

    if (status === 'connected') {
      update.approvedAt = new Date();
    }

    if (status === 'left') {
      update.leftAt = new Date();
      update.socketId = undefined;
      update.streamKey = undefined;
    }

    const participant = await Participant.findByIdAndUpdate(
      participantId,
      update,
      { new: true }
    );

    if (!participant) {
      throw new Error('Participant not found');
    }

    console.log(`✅ [SessionState] Participant ${participant.name} status → ${status}`);
    return participant;
  }

  /**
   * Update participant by socket ID
   */
  async updateParticipantBySocket(
    socketId: string,
    update: Partial<IParticipant>
  ): Promise<IParticipant | null> {
    const participant = await Participant.findOneAndUpdate(
      { socketId },
      update,
      { new: true }
    );

    return participant;
  }

  /**
   * Add stream to participant and session
   */
  async addStream(
    participantId: string,
    streamData: {
      streamKey: string;
      rtmpUrl?: string;
      hlsUrl: string;
    }
  ): Promise<void> {
    const participant = await Participant.findByIdAndUpdate(
      participantId,
      {
        streamKey: streamData.streamKey,
        rtmpUrl: streamData.rtmpUrl,
        hlsUrl: streamData.hlsUrl,
      },
      { new: true }
    );

    if (!participant) {
      throw new Error('Participant not found');
    }

    // Add to session's active streams
    await Session.findByIdAndUpdate(participant.sessionId, {
      $addToSet: {
        activeStreams: {
          userId: participant.userId,
          streamKey: streamData.streamKey,
          hlsUrl: streamData.hlsUrl,
          startedAt: new Date(),
        },
      },
    });

    console.log(`✅ [SessionState] Stream added for ${participant.name}: ${streamData.streamKey}`);
  }

  /**
   * Remove stream from participant and session
   */
  async removeStream(participantId: string): Promise<void> {
    const participant = await Participant.findById(participantId);

    if (!participant || !participant.streamKey) {
      return;
    }

    const streamKey = participant.streamKey;

    // Remove from participant
    participant.streamKey = undefined;
    participant.rtmpUrl = undefined;
    participant.hlsUrl = undefined;
    await participant.save();

    // Remove from session's active streams
    await Session.findByIdAndUpdate(participant.sessionId, {
      $pull: {
        activeStreams: { streamKey },
      },
    });

    console.log(`✅ [SessionState] Stream removed for ${participant.name}`);
  }

  /**
   * Handle participant disconnect (network issue or page close)
   */
  async handleDisconnect(socketId: string): Promise<void> {
    const participant = await Participant.findOne({ socketId });

    if (!participant) {
      return;
    }

    console.log(`🔌 [SessionState] Participant ${participant.name} disconnected`);

    // Mark as disconnected (not left - they can rejoin)
    participant.status = 'disconnected';
    participant.socketId = undefined;

    // ✅ FIX: Clear screen sharing and additional sources on disconnect
    // When a user closes the page/refreshes:
    // 1. Browser destroys all MediaStreams
    // 2. WebRTC WHIP connections to MediaMTX are terminated
    // 3. Streams no longer exist on MediaMTX
    // Therefore, we must clear this state to prevent rejoining users from trying to play non-existent streams
    const hadScreenShare = participant.isScreenSharing;
    const additionalSourceCount = participant.additionalSources?.length || 0;

    participant.isScreenSharing = false;
    participant.additionalSources = [];

    if (hadScreenShare) {
      console.log(`🖥️ [SessionState] Cleared screen sharing state for ${participant.name}`);
    }
    if (additionalSourceCount > 0) {
      console.log(`📹 [SessionState] Cleared ${additionalSourceCount} additional sources for ${participant.name}`);
    }

    await participant.save();

    // Update session participants array
    await Session.findByIdAndUpdate(participant.sessionId, {
      $pull: {
        participants: { socketId },
      },
    });

    // Clean up stream
    await this.removeStream((participant._id as any).toString());
  }

  /**
   * Check if user can rejoin session
   */
  async canUserRejoin(sessionId: string, userId: string): Promise<{
    canRejoin: boolean;
    reason?: string;
    participant?: IParticipant;
  }> {
    const session = await Session.findById(sessionId);

    if (!session) {
      return { canRejoin: false, reason: 'Session not found' };
    }

    if (session.status === 'ended' || session.status === 'cancelled') {
      return { canRejoin: false, reason: 'Session has ended' };
    }

    const participant = await Participant.findOne({
      sessionId,
      userId,
    });

    if (!participant) {
      // Never joined before - can join as new
      return { canRejoin: true };
    }

    if (participant.status === 'left') {
      return { canRejoin: false, reason: 'You left the session' };
    }

    // Disconnected or was connected - can rejoin
    return { canRejoin: true, participant };
  }

  /**
   * Get session with all participants
   */
  async getSessionWithParticipants(sessionId: string): Promise<{
    session: ISession;
    participants: IParticipant[];
  }> {
    const session = await Session.findById(sessionId);

    if (!session) {
      throw new Error('Session not found');
    }

    const participants = await Participant.find({
      sessionId,
      status: { $ne: 'left' },
    });

    return { session, participants };
  }

  /**
   * Get active participants in session
   */
  async getActiveParticipants(sessionId: string): Promise<IParticipant[]> {
    return await Participant.find({
      sessionId,
      status: { $in: ['connected', 'waiting_room'] },
    });
  }

  /**
   * Clean up session when all participants leave
   */
  async cleanupIfEmpty(sessionId: string): Promise<void> {
    const activeParticipants = await this.getActiveParticipants(sessionId);

    if (activeParticipants.length === 0) {
      console.log(`🧹 [SessionState] No active participants, scheduling cleanup`);

      // Wait 10 minutes before ending session
      setTimeout(async () => {
        const stillActive = await this.getActiveParticipants(sessionId);

        if (stillActive.length === 0) {
          console.log(`🧹 [SessionState] Ending empty session ${sessionId}`);
          await this.updateSessionStatus(sessionId, 'ended');
        }
      }, 10 * 60 * 1000); // 10 minutes
    }
  }

  /**
   * Update participant media state
   */
  async updateMediaState(
    participantId: string,
    state: {
      isCameraOn?: boolean;
      isMicOn?: boolean;
      isScreenSharing?: boolean;
    }
  ): Promise<void> {
    await Participant.findByIdAndUpdate(participantId, state);
  }

  /**
   * Update participant connection quality
   */
  async updateConnectionQuality(
    participantId: string,
    quality: IParticipant['connectionQuality']
  ): Promise<void> {
    await Participant.findByIdAndUpdate(participantId, {
      connectionQuality: quality,
    });
  }

  /**
   * Get participant by socket ID
   */
  async getParticipantBySocket(socketId: string): Promise<IParticipant | null> {
    return await Participant.findOne({ socketId });
  }

  /**
   * Get participant by user ID in session
   */
  async getParticipant(sessionId: string, userId: string): Promise<IParticipant | null> {
    return await Participant.findOne({
      sessionId,
      userId,
      status: { $ne: 'left' },
    });
  }

  /**
   * Get participant by user ID in session (alias for compatibility)
   */
  async getParticipantByUserId(sessionId: string, userId: string): Promise<IParticipant | null> {
    return await this.getParticipant(sessionId, userId);
  }

  /**
   * Remove participant after reconnection timeout expires
   */
  async removeParticipantAfterTimeout(participantId: string): Promise<void> {
    const participant = await Participant.findById(participantId);

    if (!participant) {
      console.log(`⚠️ [SessionState] No participant found with id ${participantId} to remove`);
      return;
    }

    console.log(`⏱️ [SessionState] Removing participant ${participant.name} after timeout`);

    // Mark as left
    await this.updateParticipantStatus(participantId, 'left');

    // Clean up stream if any
    await this.removeStream(participantId);
  }

  /**
   * Approve participant from waiting room
   */
  async approveParticipant(participantId: string): Promise<IParticipant> {
    return await this.updateParticipantStatus(participantId, 'connected', {
      approvedAt: new Date(),
    });
  }

  /**
   * Reject participant from waiting room
   */
  async rejectParticipant(participantId: string): Promise<void> {
    await this.updateParticipantStatus(participantId, 'left');
  }

  /**
   * Transfer host role to another participant
   */
  async transferHost(
    sessionId: string,
    newHostParticipantId: string
  ): Promise<void> {
    // Remove host role from current host
    await Participant.updateMany(
      { sessionId, role: 'host' },
      { role: 'producer' }
    );

    // Assign host role to new host
    const newHost = await Participant.findByIdAndUpdate(
      newHostParticipantId,
      { role: 'host' },
      { new: true }
    );

    if (!newHost) {
      throw new Error('New host not found');
    }

    // Update session owner
    await Session.findByIdAndUpdate(sessionId, {
      userId: newHost.userId,
    });

    console.log(`👑 [SessionState] Host transferred to ${newHost.name}`);
  }
}

export default new SessionStateService();
