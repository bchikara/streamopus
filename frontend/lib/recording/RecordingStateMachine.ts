/**
 * RecordingStateMachine.ts
 *
 * Formal state machine for recording lifecycle
 * Prevents ALL race conditions with atomic state transitions
 *
 * States: idle → initializing → ready → recording → paused → stopping → stopped → error
 *
 * Based on Riverside.fm architecture:
 * - Atomic transitions with mutex locks
 * - Guard conditions for validation
 * - State history tracking
 * - Automatic timeout detection
 */

export enum RecordingState {
  IDLE = 'idle',
  INITIALIZING = 'initializing',
  READY = 'ready',
  RECORDING = 'recording',
  PAUSED = 'paused',
  STOPPING = 'stopping',
  STOPPED = 'stopped',
  ERROR = 'error'
}

export enum RecordingEvent {
  INITIALIZE = 'initialize',
  READY = 'ready',
  START = 'start',
  PAUSE = 'pause',
  RESUME = 'resume',
  STOP = 'stop',
  ERROR = 'error',
  RESET = 'reset'
}

interface StateTransition {
  from: RecordingState;
  to: RecordingState;
  event: RecordingEvent;
  guard?: () => boolean | Promise<boolean>;
  onEnter?: () => void | Promise<void>;
  onExit?: () => void | Promise<void>;
}

interface StateHistoryEntry {
  from: RecordingState;
  to: RecordingState;
  event: RecordingEvent;
  timestamp: number;
  success: boolean;
  error?: string;
}

interface StateMachineConfig {
  onStateChange?: (from: RecordingState, to: RecordingState, event: RecordingEvent) => void;
  onError?: (error: Error, state: RecordingState) => void;
  stateTimeout?: number; // Max time in a state before warning (ms)
}

/**
 * Mutex for atomic state transitions
 * Ensures only one transition happens at a time
 */
class Mutex {
  private locked = false;
  private queue: Array<() => void> = [];

  async acquire(): Promise<() => void> {
    return new Promise((resolve) => {
      if (!this.locked) {
        this.locked = true;
        resolve(() => this.release());
      } else {
        this.queue.push(() => {
          this.locked = true;
          resolve(() => this.release());
        });
      }
    });
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) {
      next();
    } else {
      this.locked = false;
    }
  }
}

/**
 * RecordingStateMachine
 *
 * Manages recording state with atomic transitions
 */
export class RecordingStateMachine {
  private currentState: RecordingState = RecordingState.IDLE;
  private mutex = new Mutex();
  private config: StateMachineConfig;
  private history: StateHistoryEntry[] = [];
  private stateEntryTime = Date.now();
  private timeoutCheckInterval?: NodeJS.Timeout;

  // Define valid state transitions
  private transitions: StateTransition[] = [
    // Initialization flow
    { from: RecordingState.IDLE, to: RecordingState.INITIALIZING, event: RecordingEvent.INITIALIZE },
    { from: RecordingState.INITIALIZING, to: RecordingState.READY, event: RecordingEvent.READY },
    { from: RecordingState.INITIALIZING, to: RecordingState.ERROR, event: RecordingEvent.ERROR },

    // Recording flow
    { from: RecordingState.READY, to: RecordingState.RECORDING, event: RecordingEvent.START },
    { from: RecordingState.RECORDING, to: RecordingState.PAUSED, event: RecordingEvent.PAUSE },
    { from: RecordingState.PAUSED, to: RecordingState.RECORDING, event: RecordingEvent.RESUME },
    { from: RecordingState.RECORDING, to: RecordingState.STOPPING, event: RecordingEvent.STOP },
    { from: RecordingState.PAUSED, to: RecordingState.STOPPING, event: RecordingEvent.STOP },
    { from: RecordingState.STOPPING, to: RecordingState.STOPPED, event: RecordingEvent.STOP },

    // Error handling
    { from: RecordingState.READY, to: RecordingState.ERROR, event: RecordingEvent.ERROR },
    { from: RecordingState.RECORDING, to: RecordingState.ERROR, event: RecordingEvent.ERROR },
    { from: RecordingState.PAUSED, to: RecordingState.ERROR, event: RecordingEvent.ERROR },
    { from: RecordingState.STOPPING, to: RecordingState.ERROR, event: RecordingEvent.ERROR },

    // ✅ FIX: Allow recovery from error state
    // Reset from any state
    { from: RecordingState.ERROR, to: RecordingState.IDLE, event: RecordingEvent.RESET },
    { from: RecordingState.STOPPED, to: RecordingState.IDLE, event: RecordingEvent.RESET },
    // ✅ FIX: Allow re-initialization from error/stopped state (for retry scenarios)
    { from: RecordingState.ERROR, to: RecordingState.INITIALIZING, event: RecordingEvent.INITIALIZE },
    { from: RecordingState.STOPPED, to: RecordingState.INITIALIZING, event: RecordingEvent.INITIALIZE },
  ];

  constructor(config: StateMachineConfig = {}) {
    this.config = config;
    this.stateEntryTime = Date.now();

    // Start timeout checker if configured
    if (config.stateTimeout) {
      this.startTimeoutChecker();
    }

    console.log('[StateMachine] Initialized in state:', this.currentState);
  }

  /**
   * Get current state
   */
  getState(): RecordingState {
    return this.currentState;
  }

  /**
   * Check if in a specific state
   */
  is(state: RecordingState): boolean {
    return this.currentState === state;
  }

  /**
   * Check if can transition to a state
   */
  can(event: RecordingEvent): boolean {
    return this.transitions.some(
      t => t.from === this.currentState && t.event === event
    );
  }

  /**
   * Transition to new state (atomic with mutex)
   * This is the CRITICAL method that prevents race conditions
   */
  async transition(event: RecordingEvent, context?: any): Promise<void> {
    // Acquire mutex lock (blocks concurrent transitions)
    const release = await this.mutex.acquire();

    try {
      // Find valid transition
      const transition = this.transitions.find(
        t => t.from === this.currentState && t.event === event
      );

      if (!transition) {
        throw new Error(
          `Invalid transition: ${this.currentState} -> ${event} (no transition defined)`
        );
      }

      const fromState = this.currentState;
      const toState = transition.to;

      console.log('[StateMachine] Transition:', {
        from: fromState,
        to: toState,
        event,
        context
      });

      // Execute guard condition (if defined)
      if (transition.guard) {
        const guardResult = await transition.guard();
        if (!guardResult) {
          throw new Error(
            `Transition blocked by guard: ${fromState} -> ${toState} (${event})`
          );
        }
      }

      // Execute onExit for current state
      if (transition.onExit) {
        await transition.onExit();
      }

      // Update state (atomic operation)
      this.currentState = toState;
      this.stateEntryTime = Date.now();

      // Execute onEnter for new state
      if (transition.onEnter) {
        await transition.onEnter();
      }

      // Record in history
      this.addToHistory({
        from: fromState,
        to: toState,
        event,
        timestamp: Date.now(),
        success: true
      });

      // Notify callback
      if (this.config.onStateChange) {
        this.config.onStateChange(fromState, toState, event);
      }

      console.log('[StateMachine] ✅ Transition complete:', {
        from: fromState,
        to: toState,
        event
      });

    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));

      console.error('[StateMachine] ❌ Transition failed:', {
        currentState: this.currentState,
        event,
        error: err.message
      });

      // Record failed transition in history
      this.addToHistory({
        from: this.currentState,
        to: this.currentState, // No state change on error
        event,
        timestamp: Date.now(),
        success: false,
        error: err.message
      });

      // Notify error callback
      if (this.config.onError) {
        this.config.onError(err, this.currentState);
      }

      throw err;
    } finally {
      // Always release mutex lock
      release();
    }
  }

  /**
   * Get state history
   */
  getHistory(): StateHistoryEntry[] {
    return [...this.history];
  }

  /**
   * Get time in current state (ms)
   */
  getTimeInState(): number {
    return Date.now() - this.stateEntryTime;
  }

  /**
   * Add transition to history
   */
  private addToHistory(entry: StateHistoryEntry): void {
    this.history.push(entry);

    // Keep only last 50 entries
    if (this.history.length > 50) {
      this.history = this.history.slice(-50);
    }
  }

  /**
   * Start timeout checker
   * Warns if stuck in a state for too long
   */
  private startTimeoutChecker(): void {
    this.timeoutCheckInterval = setInterval(() => {
      // ✅ FIX: Don't check timeout for "idle" state - it's expected to stay idle indefinitely
      // Only monitor timeout for active recording states that should progress
      if (this.currentState !== 'idle') {
        const timeInState = this.getTimeInState();
        const timeout = this.config.stateTimeout || 300000; // 5 minutes default

        if (timeInState > timeout) {
          console.warn('[StateMachine] ⚠️ State timeout warning:', {
            state: this.currentState,
            timeInState: `${(timeInState / 1000).toFixed(1)}s`,
            timeout: `${(timeout / 1000).toFixed(1)}s`
          });

          // Emit error callback if configured
          if (this.config.onError) {
            this.config.onError(
              new Error(`State timeout: stuck in ${this.currentState} for ${timeInState}ms`),
              this.currentState
            );
          }
        }
      }
    }, 30000); // Check every 30 seconds
  }

  /**
   * Cleanup
   */
  /**
   * Reset state machine to IDLE (for cleanup/recovery)
   */
  async reset(): Promise<void> {
    const release = await this.mutex.acquire();

    try {
      console.log('[StateMachine] Resetting to IDLE from:', this.currentState);

      // Force reset to IDLE regardless of current state
      const fromState = this.currentState;
      this.currentState = RecordingState.IDLE;
      this.stateEntryTime = Date.now();

      // Record transition in history
      this.history.push({
        from: fromState,
        to: RecordingState.IDLE,
        event: RecordingEvent.RESET,
        timestamp: Date.now(),
        success: true,
      });

      // Notify listeners
      if (this.config.onStateChange) {
        this.config.onStateChange(fromState, RecordingState.IDLE, RecordingEvent.RESET);
      }

      console.log('[StateMachine] ✅ Reset complete');
    } finally {
      release();
    }
  }

  destroy(): void {
    console.log('[StateMachine] Destroying...');

    if (this.timeoutCheckInterval) {
      clearInterval(this.timeoutCheckInterval);
    }

    // Reset to IDLE before destroying
    this.currentState = RecordingState.IDLE;
    this.history = [];
  }

  /**
   * Get summary for debugging
   */
  getSummary(): {
    currentState: RecordingState;
    timeInState: number;
    historyCount: number;
    recentTransitions: StateHistoryEntry[];
  } {
    return {
      currentState: this.currentState,
      timeInState: this.getTimeInState(),
      historyCount: this.history.length,
      recentTransitions: this.history.slice(-5)
    };
  }
}

/**
 * Factory function to create a state machine with common config
 */
export function createRecordingStateMachine(
  onStateChange?: (from: RecordingState, to: RecordingState, event: RecordingEvent) => void
): RecordingStateMachine {
  return new RecordingStateMachine({
    onStateChange,
    onError: (error, state) => {
      console.error('[StateMachine] Error in state:', state, error);
    },
    stateTimeout: 300000 // 5 minutes
  });
}
