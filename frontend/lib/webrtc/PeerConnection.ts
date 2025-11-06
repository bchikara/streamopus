import SimplePeer from 'simple-peer';

export interface PeerConnectionOptions {
  initiator: boolean;
  stream: MediaStream;
  onSignal: (signal: any) => void;
  onStream: (stream: MediaStream) => void;
  onClose: () => void;
  onError: (error: Error) => void;
}

export class PeerConnection {
  private peer: SimplePeer.Instance;
  private socketId: string;

  constructor(socketId: string, options: PeerConnectionOptions) {
    this.socketId = socketId;

    this.peer = new SimplePeer({
      initiator: options.initiator,
      stream: options.stream,
      trickle: true,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ],
      },
    });

    // Handle signaling data (offer/answer/ice-candidate)
    this.peer.on('signal', (signal: any) => {
      console.log(`📡 [Peer] Signaling ${this.socketId}`, signal.type || 'ice-candidate');
      // This will be sent via socket.io to the other peer
      options.onSignal(signal);
    });

    // Handle incoming stream
    this.peer.on('stream', (stream: MediaStream) => {
      console.log(`📹 [Peer] Received stream from ${socketId}`, {
        streamId: stream.id,
        videoTracks: stream.getVideoTracks().length,
        audioTracks: stream.getAudioTracks().length,
        videoTrack: stream.getVideoTracks()[0]?.label,
        audioTrack: stream.getAudioTracks()[0]?.label,
      });
      options.onStream(stream);
    });

    // Handle connection close
    this.peer.on('close', () => {
      console.log(`🔌 [Peer] Connection closed with ${socketId}`);
      options.onClose();
    });

    // Handle errors
    this.peer.on('error', (error: Error) => {
      console.error(`❌ [Peer] Error with ${socketId}:`, error);
      options.onError(error);
    });

    // Handle connection state
    this.peer.on('connect', () => {
      console.log(`✅ [Peer] Connected to ${socketId}`);
    });

    // Listen for dynamically added tracks (like media audio)
    try {
      const pc = (this.peer as any)._pc as RTCPeerConnection;
      if (pc) {
        pc.addEventListener('track', (event) => {
          const remoteStream = event.streams[0];
          if (remoteStream) {
            options.onStream(remoteStream);
          }
        });
      }
    } catch (error) {
      // Silent fail
    }
  }

  // Receive signal from remote peer
  signal(data: any) {
    try {
      this.peer.signal(data);
    } catch (error) {
      console.error(`❌ [Peer] Error signaling with ${this.socketId}:`, error);
    }
  }

  // Destroy peer connection
  destroy() {
    try {
      this.peer.destroy();
      console.log(`🗑️ [Peer] Destroyed connection with ${this.socketId}`);
    } catch (error) {
      console.error(`❌ [Peer] Error destroying ${this.socketId}:`, error);
    }
  }

  getSocketId(): string {
    return this.socketId;
  }

  // Add track to peer connection
  addTrack(track: MediaStreamTrack, stream: MediaStream) {
    try {
      // Access the underlying RTCPeerConnection from simple-peer
      const pc = (this.peer as any)._pc as RTCPeerConnection;

      if (pc) {
        // Check if track already exists
        const existingTrack = pc.getSenders().find(sender => sender.track?.id === track.id);
        if (existingTrack) {
          console.log(`⚠️ [Peer] Track ${track.id} already added to ${this.socketId}`);
          return;
        }

        // Add the track to the connection
        pc.addTrack(track, stream);
        console.log(`✅ [Peer] Added track ${track.label} to ${this.socketId}`);
      }
    } catch (error) {
      console.error(`❌ [Peer] Error adding track to ${this.socketId}:`, error);
    }
  }

  // Remove track by label
  removeTrack(label: string) {
    try {
      // Access the underlying RTCPeerConnection from simple-peer
      const pc = (this.peer as any)._pc as RTCPeerConnection;

      if (pc) {
        const senders = pc.getSenders();
        const sender = senders.find(s => s.track?.label === label);

        if (sender) {
          pc.removeTrack(sender);
          console.log(`✅ [Peer] Removed track ${label} from ${this.socketId}`);
        }
      }
    } catch (error) {
      console.error(`❌ [Peer] Error removing track from ${this.socketId}:`, error);
    }
  }
}
