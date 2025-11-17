/**
 * Connection Management System - Main Exports
 * Discord-like connection architecture for production-grade reliability
 */

// Core Components
export { ConnectionManager } from './ConnectionManager';
export { StateMachine } from './StateMachine';
export { HealthMonitor } from './HealthMonitor';
export { ReconnectionEngine } from './ReconnectionEngine';
export { ICEManager } from './ICEManager';

// Publishing Guard (prevents duplicate WHIP publishers)
export { publishingGuard } from '../streaming/PublishingGuard';

// Types
export type {
  ConnectionState,
  ConnectionQuality,
  ConnectionConfig,
  ConnectionMetrics,
  ConnectionCallbacks,
  FailureReason,
  RetryStrategy,
  ConnectionStateTransition,
  StateTransitionMap,
} from './types';

// Enums and Constants
export {
  ConnectionState,
  ConnectionQuality,
  FailureReason,
  DEFAULT_CONFIG,
  DEFAULT_ICE_SERVERS,
} from './types';

// Type guard helpers
export type { ConnectionCallbacks } from './ConnectionManager';
