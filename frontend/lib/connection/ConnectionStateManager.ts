import { logger } from '@/lib/logger';

export enum ConnectionPhase {
  IDLE = 'idle',
  SOCKET_CONNECTING = 'socket_connecting',
  SOCKET_CONNECTED = 'socket_connected',
  WEBRTC_CONNECTING = 'webrtc_connecting',
  WEBRTC_CONNECTED = 'webrtc_connected',
  CONNECTED = 'connected',
  DISCONNECTING = 'disconnecting',
  RECONNECTING = 'reconnecting',
  FAILED = 'failed'
}

interface JoinAttempt {
  sessionId: string;
  userId: string;
  promise: Promise<void>;
  startTime: number;
  phase: ConnectionPhase;
  abortController: AbortController;
}

interface ConnectionState {
  currentSessionId: string | null;
  currentUserId: string | null;
  phase: ConnectionPhase;
  lastJoinAttempt: number;
  consecutiveFailures: number;
}

interface ConnectionStateConfig {
  maxConsecutiveFailures: number;
  minRetryDelay: number;
  maxRetryDelay: number;
  joinTimeout: number;
}

/**
 * ConnectionStateManager
 *
 * Prevents duplicate join attempts and manages connection lifecycle
 */
export class ConnectionStateManager {
  private pendingJoin: JoinAttempt | null = null;
  private state: ConnectionState = {
    currentSessionId: null,
    currentUserId: null,
    phase: ConnectionPhase.IDLE,
    lastJoinAttempt: 0,
    consecutiveFailures: 0
  };

  private config: ConnectionStateConfig = {
    maxConsecutiveFailures: 3,
    minRetryDelay: 1000, // 1s
    maxRetryDelay: 30000, // 30s
    joinTimeout: 30000 // 30s
  };

  /**
   * Idempotent join - multiple calls return the same promise
   * This prevents the "duplicate publisher" race condition
   */
  async join(
    sessionId: string,
    userId: string,
    joinFn: (signal: AbortSignal) => Promise<void>
  ): Promise<void> {
    // Check if already joining this exact session
    if (this.pendingJoin) {
      if (this.pendingJoin.sessionId === sessionId && this.pendingJoin.userId === userId) {
        logger.debug('[ConnectionState] join in progress, returning existing promise', {
          sessionId,
          userId,
          phase: this.pendingJoin.phase,
          age: Date.now() - this.pendingJoin.startTime,
        });
        return this.pendingJoin.promise;
      } else {
        logger.info('[ConnectionState] cancelling existing join for different session', {
          existing: this.pendingJoin.sessionId,
          incoming: sessionId,
        });
        this.pendingJoin.abortController.abort();
        await this.pendingJoin.promise.catch(() => {}); // Ignore cancellation error
      }
    }

    // Check minimum retry delay
    const timeSinceLastAttempt = Date.now() - this.state.lastJoinAttempt;
    if (timeSinceLastAttempt < this.config.minRetryDelay) {
      const waitTime = this.config.minRetryDelay - timeSinceLastAttempt;
      logger.debug('[ConnectionState] rate limiting join attempts', { waitMs: waitTime });
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }

    // Create new join attempt
    const abortController = new AbortController();
    const attempt: JoinAttempt = {
      sessionId,
      userId,
      promise: this.executeJoin(sessionId, userId, joinFn, abortController.signal),
      startTime: Date.now(),
      phase: ConnectionPhase.SOCKET_CONNECTING,
      abortController
    };

    this.pendingJoin = attempt;
    this.state.lastJoinAttempt = Date.now();

    try {
      await attempt.promise;

      // Success - update state
      this.state.currentSessionId = sessionId;
      this.state.currentUserId = userId;
      this.state.phase = ConnectionPhase.CONNECTED;
      this.state.consecutiveFailures = 0;

      logger.info('[ConnectionState] join succeeded', { sessionId, userId });

    } catch (error) {
      // Failure - update state
      this.state.consecutiveFailures++;
      this.state.phase = ConnectionPhase.FAILED;

      logger.error('[ConnectionState] join failed', error instanceof Error ? error : new Error(String(error)));

      throw error;

    } finally {
      // Clear pending join
      if (this.pendingJoin === attempt) {
        this.pendingJoin = null;
      }
    }
  }

  /**
   * Execute the join operation with timeout and abort handling
   */
  private async executeJoin(
    sessionId: string,
    userId: string,
    joinFn: (signal: AbortSignal) => Promise<void>,
    signal: AbortSignal
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Join timeout after ${this.config.joinTimeout}ms`));
      }, this.config.joinTimeout);

      // Handle abort signal
      signal.addEventListener('abort', () => {
        clearTimeout(timeout);
        reject(new Error('Join cancelled'));
      });

      // Execute join
      joinFn(signal)
        .then(() => {
          clearTimeout(timeout);
          resolve();
        })
        .catch((error) => {
          clearTimeout(timeout);
          reject(error);
        });
    });
  }

  /**
   * Leave current session
   */
  async leave(): Promise<void> {
    logger.info('[ConnectionState] leaving session', { sessionId: this.state.currentSessionId });

    // Cancel any pending join
    if (this.pendingJoin) {
      this.pendingJoin.abortController.abort();
      await this.pendingJoin.promise.catch(() => {}); // Ignore error
    }

    // Reset state
    this.state.currentSessionId = null;
    this.state.currentUserId = null;
    this.state.phase = ConnectionPhase.IDLE;
    this.pendingJoin = null;
  }

  /**
   * Check if currently in a session
   */
  isInSession(sessionId?: string): boolean {
    if (sessionId) {
      return this.state.currentSessionId === sessionId;
    }
    return this.state.currentSessionId !== null;
  }

  /**
   * Check if currently joining
   */
  isJoining(): boolean {
    return this.pendingJoin !== null;
  }

  /**
   * Get current state
   */
  getState(): ConnectionState {
    return { ...this.state };
  }

  /**
   * Get retry delay based on consecutive failures (exponential backoff)
   */
  getRetryDelay(): number {
    const baseDelay = this.config.minRetryDelay;
    const exponentialDelay = baseDelay * Math.pow(2, this.state.consecutiveFailures);
    return Math.min(exponentialDelay, this.config.maxRetryDelay);
  }

  /**
   * Should retry join after failure?
   */
  shouldRetry(): boolean {
    return this.state.consecutiveFailures < this.config.maxConsecutiveFailures;
  }

  /**
   * Reset failure counter (e.g., after manual retry)
   */
  resetFailures(): void {
    this.state.consecutiveFailures = 0;
  }
}

/**
 * Singleton instance for global access
 */
export const connectionStateManager = new ConnectionStateManager();
