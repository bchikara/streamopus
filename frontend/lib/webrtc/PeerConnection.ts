import SimplePeer from 'simple-peer';

export interface PeerConnectionOptions {
  initiator: boolean;
  stream: MediaStream;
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
      // This will be sent via socket.io to the other peer
      if (options.onSignal) {
        options.onSignal(signal);
      }
    });

    // Handle incoming stream
    this.peer.on('stream', (stream: MediaStream) => {
      console.log(`📹 [Peer] Received stream from ${socketId}`);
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
}

// Extend the options interface
interface ExtendedPeerConnectionOptions extends PeerConnectionOptions {
  onSignal?: (signal: any) => void;
}
