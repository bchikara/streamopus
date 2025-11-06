import { Socket } from 'socket.io-client';
import { PeerConnection } from './PeerConnection';
import type { Participant } from '@/types/studio';

export class StudioManager {
  private socket: Socket;
  private studioId: string;
  private userId: string;
  private userName: string;
  private role: 'host' | 'guest';
  private localStream: MediaStream | null = null;
  private peers: Map<string, PeerConnection> = new Map();
  private onParticipantStreamCallback: ((socketId: string, stream: MediaStream) => void) | null = null;
  private onParticipantLeftCallback: ((socketId: string) => void) | null = null;

  constructor(
    socket: Socket,
    studioId: string,
    userId: string,
    userName: string,
    role: 'host' | 'guest'
  ) {
    this.socket = socket;
    this.studioId = studioId;
    this.userId = userId;
    this.userName = userName;
    this.role = role;

    this.setupSocketListeners();
  }

  private setupSocketListeners() {
    // Existing participants when you join
    this.socket.on('existing-participants', (participants: Participant[]) => {
      console.log(`👥 [Studio] Found ${participants.length} existing participants`, participants);

      // Create peer connection for each existing participant
      participants.forEach((participant) => {
        console.log(`🔗 [Studio] Creating peer connection as INITIATOR for ${participant.userName} (${participant.socketId})`);
        this.createPeerConnection(participant.socketId, true); // We initiate
      });
    });

    // New participant joined
    this.socket.on('participant-joined', (participant: Participant) => {
      console.log(`👋 [Studio] ${participant.userName} joined`);
      // They will initiate, we just wait for their signal
    });

    // Participant left
    this.socket.on('participant-left', ({ socketId }: { socketId: string }) => {
      console.log(`👋 [Studio] Participant ${socketId} left`);
      this.removePeerConnection(socketId);

      if (this.onParticipantLeftCallback) {
        this.onParticipantLeftCallback(socketId);
      }
    });

    // WebRTC signaling
    this.socket.on('signal', ({ from, signal, type }: { from: string; signal: any; type: string }) => {
      console.log(`📡 [Studio] Received ${type} from ${from}`, signal);

      let peer = this.peers.get(from);

      // If we don't have a peer connection yet, create one (non-initiator)
      if (!peer) {
        console.log(`🔗 [Studio] Creating peer connection as NON-INITIATOR for ${from} (in response to their signal)`);
        peer = this.createPeerConnection(from, false);
      }

      // Forward the signal to the peer
      console.log(`📨 [Studio] Forwarding signal to peer ${from}`);
      peer.signal(signal);
    });

    // Recording events
    this.socket.on('recording-started', () => {
      console.log('🎬 [Studio] Recording started');
    });

    this.socket.on('recording-stopped', () => {
      console.log('⏹️ [Studio] Recording stopped');
    });

    // Layout changed
    this.socket.on('layout-changed', ({ layout }: { layout: string }) => {
      console.log(`🎨 [Studio] Layout changed to: ${layout}`);
    });

    // Host mute request (for guests)
    this.socket.on('host-mute-request', ({ type }: { type: 'audio' | 'video' }) => {
      console.log(`🔇 [Studio] Host requested to mute ${type}`);
      if (type === 'audio') {
        this.toggleMic(false);
      } else {
        this.toggleCamera(false);
      }
    });
  }

  // Set local media stream
  setLocalStream(stream: MediaStream) {
    this.localStream = stream;
    console.log(`📹 [Studio] Local stream set`);

    // Add stream to all existing peer connections
    this.peers.forEach((peer) => {
      // Note: simple-peer doesn't support adding stream after creation
      // We'll need to recreate connections if stream changes
    });
  }

  // Join the studio
  join() {
    if (!this.localStream) {
      console.error('❌ [Studio] Cannot join without local stream');
      return;
    }

    console.log(`🎙️ [Studio] Joining studio: ${this.studioId}`);
    this.socket.emit('join-studio', {
      studioId: this.studioId,
      userId: this.userId,
      userName: this.userName,
      role: this.role,
    });
  }

  // Leave the studio
  leave() {
    console.log(`👋 [Studio] Leaving studio: ${this.studioId}`);

    // Destroy all peer connections
    this.peers.forEach((peer) => peer.destroy());
    this.peers.clear();

    // Stop local stream
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }

    this.socket.emit('leave-studio', this.studioId);
  }

  // Create peer connection
  private createPeerConnection(socketId: string, initiator: boolean): PeerConnection {
    if (!this.localStream) {
      throw new Error('Local stream not set');
    }

    console.log(`🔗 [Studio] Creating peer connection with ${socketId} (initiator: ${initiator})`);

    const peer = new PeerConnection(socketId, {
      initiator,
      stream: this.localStream,
      onSignal: (signal: any) => {
        // Send signal via socket.io
        const type = signal.type || (signal.sdp ? (signal.sdp.type === 'offer' ? 'offer' : 'answer') : 'ice-candidate');

        this.socket.emit('signal', {
          to: socketId,
          from: this.socket.id,
          signal,
          type,
        });
      },
      onStream: (stream: MediaStream) => {
        console.log(`📹 [Studio] Received stream from ${socketId}`);
        if (this.onParticipantStreamCallback) {
          this.onParticipantStreamCallback(socketId, stream);
        }
      },
      onClose: () => {
        console.log(`🔌 [Studio] Connection closed with ${socketId}`);
        this.removePeerConnection(socketId);
      },
      onError: (error: Error) => {
        console.error(`❌ [Studio] Peer error with ${socketId}:`, error);
      },
    });

    this.peers.set(socketId, peer);
    return peer;
  }

  // Remove peer connection
  private removePeerConnection(socketId: string) {
    const peer = this.peers.get(socketId);
    if (peer) {
      peer.destroy();
      this.peers.delete(socketId);
    }
  }

  // Toggle camera
  toggleCamera(enabled?: boolean) {
    if (!this.localStream) return;

    const videoTrack = this.localStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = enabled !== undefined ? enabled : !videoTrack.enabled;
      console.log(`📹 [Studio] Camera ${videoTrack.enabled ? 'ON' : 'OFF'}`);

      // Emit state change to backend
      this.socket.emit('camera-state-changed', {
        studioId: this.studioId,
        isCameraOn: videoTrack.enabled,
      });
    }
  }

  // Toggle microphone
  toggleMic(enabled?: boolean) {
    if (!this.localStream) return;

    const audioTrack = this.localStream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.enabled = enabled !== undefined ? enabled : !audioTrack.enabled;
      console.log(`🎤 [Studio] Microphone ${audioTrack.enabled ? 'ON' : 'OFF'}`);

      // Emit state change to backend
      this.socket.emit('mic-state-changed', {
        studioId: this.studioId,
        isMicOn: audioTrack.enabled,
      });
    }
  }

  // Callbacks
  onParticipantStream(callback: (socketId: string, stream: MediaStream) => void) {
    this.onParticipantStreamCallback = callback;
  }

  onParticipantLeft(callback: (socketId: string) => void) {
    this.onParticipantLeftCallback = callback;
  }

  // Host actions
  startRecording() {
    if (this.role !== 'host') {
      console.warn('⚠️ [Studio] Only host can start recording');
      return;
    }
    this.socket.emit('start-recording', { sessionId: this.studioId });
  }

  stopRecording() {
    if (this.role !== 'host') {
      console.warn('⚠️ [Studio] Only host can stop recording');
      return;
    }
    this.socket.emit('stop-recording', { sessionId: this.studioId });
  }

  updateLayout(layout: string) {
    if (this.role !== 'host') {
      console.warn('⚠️ [Studio] Only host can update layout');
      return;
    }
    this.socket.emit('update-layout', { sessionId: this.studioId, layout });
  }

  muteParticipant(socketId: string, type: 'audio' | 'video') {
    if (this.role !== 'host') {
      console.warn('⚠️ [Studio] Only host can mute participants');
      return;
    }
    this.socket.emit('mute-participant', {
      studioId: this.studioId,
      targetSocketId: socketId,
      type,
    });
  }

  // Add media track to all peer connections
  addMediaTrack(track: MediaStreamTrack, stream: MediaStream) {
    this.peers.forEach((peer, socketId) => {
      try {
        peer.addTrack(track, stream);
      } catch (error) {
        // Silent fail
      }
    });
  }

  // Remove media track from all peer connections
  removeMediaTrack() {
    this.peers.forEach((peer, socketId) => {
      try {
        peer.removeTrack('media-audio');
      } catch (error) {
        // Silent fail
      }
    });
  }
}
