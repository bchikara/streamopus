/**
 * Connection Types - Discord-like Connection Architecture
 * Defines all types used across connection management system
 */

export enum ConnectionState {
  // Initial states
  IDLE = 'idle',
  INITIALIZING = 'initializing',

  // Connection states
  CONNECTING = 'connecting',
  AUTHENTICATING = 'authenticating',
  CONNECTED = 'connected',

  // Degraded states
  RECONNECTING = 'reconnecting',
  DEGRADED = 'degraded',

  // Failed states
  FAILED = 'failed',
  DISCONNECTED = 'disconnected',
}

export enum ConnectionQuality {
  EXCELLENT = 'excellent',  // < 50ms RTT, < 1% loss
  GOOD = 'good',            // < 100ms RTT, < 5% loss
  FAIR = 'fair',            // < 200ms RTT, < 10% loss
  POOR = 'poor',            // > 200ms RTT or > 10% loss
  OFFLINE = 'offline',      // No connection
}

export enum FailureReason {
  NETWORK_ERROR = 'network_error',
  PUBLISHER_CONFLICT = 'publisher_conflict',
  AUTHENTICATION_FAILED = 'authentication_failed',
  MEDIA_ERROR = 'media_error',
  ICE_FAILED = 'ice_failed',
  TIMEOUT = 'timeout',
  UNKNOWN = 'unknown',
}

export interface ConnectionConfig {
  // Session info
  sessionId: string;
  userId: string;
  userName: string;
  role: 'host' | 'guest' | 'producer';

  // MediaMTX endpoints
  mediaMtxUrl?: string;
  whipPath?: string;
  whepPath?: string;

  // Retry configuration
  maxRetries?: number;
  initialRetryDelay?: number;  // ms
  maxRetryDelay?: number;       // ms

  // Health monitoring
  healthCheckInterval?: number; // ms
  packetLossThreshold?: number; // percentage
  rttThreshold?: number;        // ms
  jitterThreshold?: number;     // ms

  // ICE configuration
  iceServers?: RTCIceServer[];
  iceCandidatePoolSize?: number;

  // Debug
  debug?: boolean;
}

export interface ConnectionMetrics {
  // Network stats
  packetLoss: number;      // Percentage (0-100)
  rtt: number;             // Round-trip time (ms)
  jitter: number;          // ms
  bitrate: number;         // kbps

  // Media stats
  audioLevel: number;      // 0-100
  videoFps: number;        // frames per second
  videoBitrate: number;    // kbps
  audioBitrate: number;    // kbps

  // Quality
  quality: ConnectionQuality;

  // Timestamps
  lastUpdated: Date;
}

export interface ConnectionEvent {
  type: string;
  timestamp: Date;
  data?: unknown;
}

export interface RetryStrategy {
  attempt: number;
  maxAttempts: number;
  nextDelay: number;
  reason: FailureReason;
}

export interface PublisherInfo {
  id: string;
  path: string;
  userId: string;
  sessionId: string;
  createdAt: Date;
  lastSeen: Date;
  isActive: boolean;
}

export interface SubscriberInfo {
  id: string;
  path: string;
  publisherId: string;
  createdAt: Date;
  lastSeen: Date;
  isActive: boolean;
}

export interface PeerConnectionInfo {
  id: string;
  type: 'publisher' | 'subscriber';
  state: RTCPeerConnectionState;
  iceConnectionState: RTCIceConnectionState;
  iceGatheringState: RTCIceGatheringState;
  signalingState: RTCSignalingState;
  metrics: ConnectionMetrics | null;
}

export interface ConnectionStateTransition {
  from: ConnectionState;
  to: ConnectionState;
  reason: string;
  timestamp: Date;
}

// Event types for ConnectionManager
export interface ConnectionManagerEvents {
  'state-changed': (transition: ConnectionStateTransition) => void;
  'connected': () => void;
  'disconnected': (reason: string) => void;
  'reconnecting': (attempt: number) => void;
  'failed': (reason: FailureReason) => void;
  'degraded': (metrics: ConnectionMetrics) => void;
  'quality-changed': (quality: ConnectionQuality) => void;
  'metrics': (metrics: ConnectionMetrics) => void;
  'error': (error: Error) => void;
}

// Default configuration values
export const DEFAULT_CONFIG: Partial<ConnectionConfig> = {
  maxRetries: 5,
  initialRetryDelay: 1000,
  maxRetryDelay: 30000,
  healthCheckInterval: 5000,
  packetLossThreshold: 10,
  rttThreshold: 200,
  jitterThreshold: 50,
  iceCandidatePoolSize: 10,
  debug: process.env.NODE_ENV === 'development',
};

// Default ICE servers (public STUN servers)
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];
