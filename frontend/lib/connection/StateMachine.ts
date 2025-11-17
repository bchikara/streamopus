/**
 * Connection State Machine
 * Implements Discord-like connection state transitions with validation
 */

import { EventEmitter } from 'events';
import {
  ConnectionState,
  ConnectionStateTransition,
} from './types';

interface StateTransitionMap {
  [key: string]: ConnectionState[];
}

// Define valid state transitions
const VALID_TRANSITIONS: StateTransitionMap = {
  [ConnectionState.IDLE]: [
    ConnectionState.INITIALIZING,
    ConnectionState.CONNECTED, // Allow direct reconnection
  ],
  [ConnectionState.INITIALIZING]: [
    ConnectionState.CONNECTING,
    ConnectionState.FAILED,
  ],
  [ConnectionState.CONNECTING]: [
    ConnectionState.AUTHENTICATING,
    ConnectionState.CONNECTED, // Allow direct connection without authentication
    ConnectionState.RECONNECTING,
    ConnectionState.FAILED,
  ],
  [ConnectionState.AUTHENTICATING]: [
    ConnectionState.CONNECTED,
    ConnectionState.FAILED,
  ],
  [ConnectionState.CONNECTED]: [
    ConnectionState.DEGRADED,
    ConnectionState.RECONNECTING,
    ConnectionState.DISCONNECTED,
    ConnectionState.FAILED,
  ],
  [ConnectionState.DEGRADED]: [
    ConnectionState.CONNECTED,
    ConnectionState.RECONNECTING,
    ConnectionState.FAILED,
  ],
  [ConnectionState.RECONNECTING]: [
    ConnectionState.CONNECTING,
    ConnectionState.CONNECTED,
    ConnectionState.FAILED,
  ],
  [ConnectionState.FAILED]: [
    ConnectionState.RECONNECTING,
    ConnectionState.DISCONNECTED,
    ConnectionState.INITIALIZING,
  ],
  [ConnectionState.DISCONNECTED]: [
    ConnectionState.INITIALIZING,
  ],
};

export class StateMachine extends EventEmitter {
  private currentState: ConnectionState;
  private previousState: ConnectionState | null;
  private transitionHistory: ConnectionStateTransition[];
  private debug: boolean;

  constructor(initialState: ConnectionState = ConnectionState.IDLE, debug = false) {
    super();
    this.currentState = initialState;
    this.previousState = null;
    this.transitionHistory = [];
    this.debug = debug;

    if (this.debug) {
      console.log('[StateMachine] Initialized with state:', initialState);
    }
  }

  /**
   * Get current connection state
   */
  getCurrentState(): ConnectionState {
    return this.currentState;
  }

  /**
   * Get previous connection state
   */
  getPreviousState(): ConnectionState | null {
    return this.previousState;
  }

  /**
   * Check if current state matches
   */
  is(state: ConnectionState): boolean {
    return this.currentState === state;
  }

  /**
   * Check if state is one of multiple states
   */
  isOneOf(states: ConnectionState[]): boolean {
    return states.includes(this.currentState);
  }

  /**
   * Check if transition is valid
   */
  canTransition(to: ConnectionState): boolean {
    const validStates = VALID_TRANSITIONS[this.currentState];
    return validStates ? validStates.includes(to) : false;
  }

  /**
   * Attempt state transition
   * @throws Error if transition is invalid
   */
  transition(to: ConnectionState, reason = ''): boolean {
    // Check if already in target state
    if (this.currentState === to) {
      if (this.debug) {
        console.log(`[StateMachine] Already in state ${to}, skipping transition`);
      }
      return false;
    }

    // Validate transition
    if (!this.canTransition(to)) {
      const error = `Invalid transition: ${this.currentState} → ${to}`;
      console.error('[StateMachine]', error);
      throw new Error(error);
    }

    // Record transition
    const transition: ConnectionStateTransition = {
      from: this.currentState,
      to,
      reason,
      timestamp: new Date(),
    };

    this.transitionHistory.push(transition);

    // Update states
    this.previousState = this.currentState;
    this.currentState = to;

    if (this.debug) {
      console.log(`[StateMachine] ${this.previousState} → ${to}`, reason ? `(${reason})` : '');
    }

    // Emit events
    this.emit('transition', transition);
    this.emit('state-changed', transition);
    this.emit(to, transition); // Emit specific state event

    return true;
  }

  /**
   * Force transition without validation (use with caution!)
   */
  forceTransition(to: ConnectionState, reason = 'forced'): void {
    const transition: ConnectionStateTransition = {
      from: this.currentState,
      to,
      reason,
      timestamp: new Date(),
    };

    this.previousState = this.currentState;
    this.currentState = to;

    console.warn(`[StateMachine] Forced transition: ${this.previousState} → ${to}`);

    this.transitionHistory.push(transition);
    this.emit('transition', transition);
    this.emit('state-changed', transition);
    this.emit(to, transition);
  }

  /**
   * Reset to initial state
   */
  reset(to: ConnectionState = ConnectionState.IDLE): void {
    if (this.debug) {
      console.log('[StateMachine] Resetting to:', to);
    }

    this.previousState = this.currentState;
    this.currentState = to;
    this.transitionHistory = [];

    this.emit('reset', { to, timestamp: new Date() });
  }

  /**
   * Get transition history
   */
  getHistory(): ConnectionStateTransition[] {
    return [...this.transitionHistory];
  }

  /**
   * Get recent transitions (last N)
   */
  getRecentHistory(count = 10): ConnectionStateTransition[] {
    return this.transitionHistory.slice(-count);
  }

  /**
   * Get state duration (how long in current state)
   */
  getStateDuration(): number {
    if (this.transitionHistory.length === 0) {
      return 0;
    }

    const lastTransition = this.transitionHistory[this.transitionHistory.length - 1];
    return Date.now() - lastTransition.timestamp.getTime();
  }

  /**
   * Check if state is stable (been in state for more than X ms)
   */
  isStable(minDuration = 5000): boolean {
    return this.getStateDuration() > minDuration;
  }

  /**
   * Check if currently in a failure state
   */
  isFailureState(): boolean {
    return this.isOneOf([
      ConnectionState.FAILED,
      ConnectionState.DISCONNECTED,
    ]);
  }

  /**
   * Check if currently in a transient state
   */
  isTransientState(): boolean {
    return this.isOneOf([
      ConnectionState.INITIALIZING,
      ConnectionState.CONNECTING,
      ConnectionState.AUTHENTICATING,
      ConnectionState.RECONNECTING,
    ]);
  }

  /**
   * Check if currently in a good state
   */
  isHealthyState(): boolean {
    return this.isOneOf([
      ConnectionState.CONNECTED,
      ConnectionState.DEGRADED, // Still connected, just poor quality
    ]);
  }

  /**
   * Get state description for UI
   */
  getStateDescription(): string {
    switch (this.currentState) {
      case ConnectionState.IDLE:
        return 'Not connected';
      case ConnectionState.INITIALIZING:
        return 'Initializing...';
      case ConnectionState.CONNECTING:
        return 'Connecting...';
      case ConnectionState.AUTHENTICATING:
        return 'Authenticating...';
      case ConnectionState.CONNECTED:
        return 'Connected';
      case ConnectionState.DEGRADED:
        return 'Connection unstable';
      case ConnectionState.RECONNECTING:
        return 'Reconnecting...';
      case ConnectionState.FAILED:
        return 'Connection failed';
      case ConnectionState.DISCONNECTED:
        return 'Disconnected';
      default:
        return 'Unknown';
    }
  }

  /**
   * Get state color for UI indicators
   */
  getStateColor(): string {
    switch (this.currentState) {
      case ConnectionState.CONNECTED:
        return 'green';
      case ConnectionState.DEGRADED:
        return 'yellow';
      case ConnectionState.RECONNECTING:
      case ConnectionState.CONNECTING:
      case ConnectionState.AUTHENTICATING:
      case ConnectionState.INITIALIZING:
        return 'blue';
      case ConnectionState.FAILED:
      case ConnectionState.DISCONNECTED:
        return 'red';
      case ConnectionState.IDLE:
      default:
        return 'gray';
    }
  }

  /**
   * Debug: Print transition diagram
   */
  printTransitionDiagram(): void {
    console.log('\n=== Connection State Machine ===');
    console.log('Current State:', this.currentState);
    console.log('Valid Transitions:');

    Object.entries(VALID_TRANSITIONS).forEach(([from, toStates]) => {
      console.log(`  ${from} →`, toStates.join(', '));
    });

    console.log('\nRecent History:');
    this.getRecentHistory(5).forEach((t, i) => {
      console.log(`  ${i + 1}. ${t.from} → ${t.to} (${t.reason || 'no reason'})`);
    });
    console.log('================================\n');
  }
}
