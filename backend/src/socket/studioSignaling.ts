import { Server, Socket } from 'socket.io';

// Types for WebRTC signaling
interface JoinStudioData {
  studioId: string;
  userId: string;
  userName: string;
  role: 'host' | 'guest';
}

interface SignalData {
  to: string;
  from: string;
  signal: any; // WebRTC signal (offer/answer/ice-candidate)
  type: 'offer' | 'answer' | 'ice-candidate';
}

interface ParticipantInfo {
  socketId: string;
  userId: string;
  userName: string;
  role: 'host' | 'guest';
}

// Store active studio rooms and participants
const studios = new Map<string, Map<string, ParticipantInfo>>();

export function initializeStudioSignaling(io: Server) {
  io.on('connection', (socket: Socket) => {
    console.log(`🎙️ [Studio] Client connected: ${socket.id}`);

    // Join studio room
    socket.on('join-studio', (data: JoinStudioData) => {
      const { studioId, userId, userName, role } = data;

      console.log(`🎙️ [Studio] ${userName} (${role}) joining studio: ${studioId}`);

      // Join the room
      socket.join(`studio:${studioId}`);

      // Get or create studio participant map
      if (!studios.has(studioId)) {
        studios.set(studioId, new Map());
      }
      const studioParticipants = studios.get(studioId)!;

      // Add participant
      const participantInfo: ParticipantInfo = {
        socketId: socket.id,
        userId,
        userName,
        role,
      };
      studioParticipants.set(socket.id, participantInfo);

      // Get list of existing participants (excluding the new joiner)
      const existingParticipants = Array.from(studioParticipants.values())
        .filter(p => p.socketId !== socket.id)
        .map(p => ({
          socketId: p.socketId,
          userId: p.userId,
          userName: p.userName,
          role: p.role,
        }));

      // Send existing participants to the new joiner
      socket.emit('existing-participants', existingParticipants);

      // Notify other participants about the new joiner
      socket.to(`studio:${studioId}`).emit('participant-joined', {
        socketId: socket.id,
        userId,
        userName,
        role,
      });

      console.log(`✅ [Studio] ${userName} joined. Total in studio: ${studioParticipants.size}`);
    });

    // WebRTC signaling (offer, answer, ice-candidate)
    socket.on('signal', (data: SignalData) => {
      const { to, from, signal, type } = data;

      console.log(`📡 [Studio] Signaling ${type} from ${from} to ${to}`);

      // Forward the signal to the target peer
      socket.to(to).emit('signal', {
        from: socket.id,
        signal,
        type,
      });
    });

    // Leave studio
    socket.on('leave-studio', (studioId: string) => {
      handleLeaveStudio(socket, studioId);
    });

    // Handle disconnect
    socket.on('disconnect', () => {
      console.log(`🔌 [Studio] Client disconnected: ${socket.id}`);

      // Find and remove from all studios
      studios.forEach((participants, studioId) => {
        if (participants.has(socket.id)) {
          handleLeaveStudio(socket, studioId);
        }
      });
    });

    // Mute/unmute participant (host only)
    socket.on('mute-participant', ({ studioId, targetSocketId, type }: {
      studioId: string;
      targetSocketId: string;
      type: 'audio' | 'video';
    }) => {
      const studioParticipants = studios.get(studioId);
      if (!studioParticipants) return;

      const requester = studioParticipants.get(socket.id);
      if (!requester || requester.role !== 'host') {
        console.log(`⚠️ [Studio] Unauthorized mute attempt by ${socket.id}`);
        return;
      }

      console.log(`🔇 [Studio] Host muting ${type} for ${targetSocketId}`);
      socket.to(targetSocketId).emit('host-mute-request', { type });
    });

    // Broadcast layout change (host only)
    socket.on('update-layout', ({ studioId, layout }: {
      studioId: string;
      layout: string;
    }) => {
      const studioParticipants = studios.get(studioId);
      if (!studioParticipants) return;

      const requester = studioParticipants.get(socket.id);
      if (!requester || requester.role !== 'host') {
        console.log(`⚠️ [Studio] Unauthorized layout change by ${socket.id}`);
        return;
      }

      console.log(`🎨 [Studio] Updating layout to: ${layout}`);
      socket.to(`studio:${studioId}`).emit('layout-changed', { layout });
    });

    // Recording started (host only)
    socket.on('start-recording', ({ studioId }: { studioId: string }) => {
      const studioParticipants = studios.get(studioId);
      if (!studioParticipants) return;

      const requester = studioParticipants.get(socket.id);
      if (!requester || requester.role !== 'host') {
        console.log(`⚠️ [Studio] Unauthorized recording start by ${socket.id}`);
        return;
      }

      console.log(`🎬 [Studio] Recording started in studio: ${studioId}`);
      io.to(`studio:${studioId}`).emit('recording-started', { studioId });
    });

    // Recording stopped (host only)
    socket.on('stop-recording', ({ studioId }: { studioId: string }) => {
      const studioParticipants = studios.get(studioId);
      if (!studioParticipants) return;

      const requester = studioParticipants.get(socket.id);
      if (!requester || requester.role !== 'host') {
        console.log(`⚠️ [Studio] Unauthorized recording stop by ${socket.id}`);
        return;
      }

      console.log(`⏹️ [Studio] Recording stopped in studio: ${studioId}`);
      io.to(`studio:${studioId}`).emit('recording-stopped', { studioId });
    });
  });

  console.log('✅ Studio signaling handlers initialized');
}

// Helper function to handle leaving studio
function handleLeaveStudio(socket: Socket, studioId: string) {
  const studioParticipants = studios.get(studioId);
  if (!studioParticipants) return;

  const participant = studioParticipants.get(socket.id);
  if (!participant) return;

  console.log(`👋 [Studio] ${participant.userName} leaving studio: ${studioId}`);

  // Remove from participants
  studioParticipants.delete(socket.id);

  // Leave the room
  socket.leave(`studio:${studioId}`);

  // Notify others
  socket.to(`studio:${studioId}`).emit('participant-left', {
    socketId: socket.id,
    userId: participant.userId,
  });

  // Clean up empty studios
  if (studioParticipants.size === 0) {
    studios.delete(studioId);
    console.log(`🧹 [Studio] Removed empty studio: ${studioId}`);
  } else {
    console.log(`📊 [Studio] Remaining in studio: ${studioParticipants.size}`);
  }
}

// Get studio participants (for debugging/admin)
export function getStudioParticipants(studioId: string): ParticipantInfo[] {
  const studioParticipants = studios.get(studioId);
  if (!studioParticipants) return [];
  return Array.from(studioParticipants.values());
}

// Get all active studios (for debugging/admin)
export function getActiveStudios(): string[] {
  return Array.from(studios.keys());
}
