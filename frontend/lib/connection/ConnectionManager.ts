/**
 * ConnectionManager - Main orchestrator for Discord-like connection architecture
 * Coordinates StateMachine, HealthMonitor, ReconnectionEngine, and ICEManager
 */

import { EventEmitter } from 'events';
import { StateMachine } from './StateMachine';
import { HealthMonitor } from './HealthMonitor';
import { ReconnectionEngine } from './ReconnectionEngine';
import { ICEManager } from './ICEManager';
import {
  ConnectionState,
  ConnectionQuality,
  ConnectionConfig,
  ConnectionMetrics,
  FailureReason,
  ConnectionStateTransition,
  DEFAULT_CONFIG,
} from './types';

export interface ConnectionCallbacks {
  onConnect?: () => Promise<void>;
  onDisconnect?: () => Promise<void>;
  onReconnect?: () => Promise<void>;
}

export class ConnectionManager extends EventEmitter {
  // Core components
  private stateMachine: StateMachine;
  private healthMonitor: HealthMonitor;
  private reconnectionEngine: ReconnectionEngine;
  private iceManager: ICEManager;

  // Configuration
  private config: ConnectionConfig;
  private callbacks: ConnectionCallbacks;

  // State
  private currentMetrics: ConnectionMetrics | null = null;
  private isInitialized = false;

  constructor(config: ConnectionConfig, callbacks: ConnectionCallbacks = {}) {
    super();

    // Merge with default config
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.callbacks = callbacks;

    // Initialize components
    this.stateMachine = new StateMachine(
      ConnectionState.IDLE,
      this.config.debug
    );

    this.healthMonitor = new HealthMonitor(this.config);
    this.reconnectionEngine = new ReconnectionEngine(this.config);
    this.iceManager = new ICEManager(this.config.iceServers);

    this.setupEventHandlers();
    this.isInitialized = true;

    if (this.config.debug) {
      console.log('[ConnectionManager] Initialized with config:', {
        sessionId: this.config.sessionId,
        userId: this.config.userId,
        role: this.config.role,
        maxRetries: this.config.maxRetries,
      });
    }
  }

  /**
   * Connect to session
   */
  async connect(): Promise<void> {
    if (!this.stateMachine.is(ConnectionState.IDLE)) {
      console.warn('[ConnectionManager] Already connecting or connected');
      return;
    }

    try {
      console.log('[ConnectionManager] Starting connection...');
      this.stateMachine.transition(ConnectionState.INITIALIZING, 'User initiated');

      // Call initialization callback
      if (this.callbacks.onConnect) {
        await this.callbacks.onConnect();
      }

      // Transition to connecting
      this.stateMachine.transition(ConnectionState.CONNECTING, 'Initialization complete');

      // Start health monitoring
      this.healthMonitor.start();

      // Transition to connected (will be set to authenticating if needed)
      this.stateMachine.transition(ConnectionState.CONNECTED, 'Connection established');

      this.emit('connected');

      console.log('[ConnectionManager] ✅ Connected successfully');

    } catch (error) {
      console.error('[ConnectionManager] Connection failed:', error);
      this.handleConnectionFailure(FailureReason.NETWORK_ERROR, error);
    }
  }

  /**
   * Disconnect from session
   */
  async disconnect(): Promise<void> {
    if (this.stateMachine.is(ConnectionState.DISCONNECTED)) {
      console.warn('[ConnectionManager] Already disconnected');
      return;
    }

    console.log('[ConnectionManager] Disconnecting...');

    // Stop all components
    this.healthMonitor.stop();
    this.reconnectionEngine.cancel();

    // Call disconnect callback
    if (this.callbacks.onDisconnect) {
      await this.callbacks.onDisconnect();
    }

    this.stateMachine.transition(ConnectionState.DISCONNECTED, 'User initiated');
    this.emit('disconnected', 'user-initiated');

    console.log('[ConnectionManager] Disconnected');
  }

  /**
   * Reconnect (automatic or manual)
   */
  async reconnect(): Promise<void> {
    console.log('[ConnectionManager] Attempting reconnection...');

    if (this.stateMachine.is(ConnectionState.RECONNECTING)) {
      console.warn('[ConnectionManager] Already reconnecting');
      return;
    }

    try {
      this.stateMachine.transition(ConnectionState.RECONNECTING, 'Reconnection attempt');
      this.emit('reconnecting', this.reconnectionEngine.getRetryCount() + 1);

      // Reset health monitor
      this.healthMonitor.reset();

      // Call reconnect callback (or connect callback if not provided)
      if (this.callbacks.onReconnect) {
        await this.callbacks.onReconnect();
      } else if (this.callbacks.onConnect) {
        await this.callbacks.onConnect();
      }

      // Restart health monitoring
      if (!this.healthMonitor.isMonitoring()) {
        this.healthMonitor.start();
      }

      this.stateMachine.transition(ConnectionState.CONNECTED, 'Reconnection successful');
      this.reconnectionEngine.markSuccess();

      this.emit('reconnected');

      console.log('[ConnectionManager] ✅ Reconnected successfully');

    } catch (error) {
      console.error('[ConnectionManager] Reconnection failed:', error);
      this.reconnectionEngine.markFailure(FailureReason.NETWORK_ERROR);
    }
  }

  /**
   * Handle connection failure
   */
  private handleConnectionFailure(reason: FailureReason, error?: any): void {
    console.error('[ConnectionManager] Connection failure:', reason, error);

    this.stateMachine.transition(ConnectionState.FAILED, reason);
    this.emit('failed', reason);

    // Schedule automatic reconnection
    if (this.shouldAutoReconnect(reason)) {
      console.log('[ConnectionManager] Scheduling automatic reconnection...');
      this.reconnectionEngine.scheduleRetry(reason);
    } else {
      console.log('[ConnectionManager] Not attempting reconnection for reason:', reason);
    }
  }

  /**
   * Determine if should auto-reconnect based on failure reason
   */
  private shouldAutoReconnect(reason: FailureReason): boolean {
    // Don't auto-reconnect for authentication failures
    if (reason === FailureReason.AUTHENTICATION_FAILED) {
      return false;
    }

    // Auto-reconnect for network issues
    return true;
  }

  /**
   * Setup event handlers for all components
   */
  private setupEventHandlers(): void {
    // State machine events
    this.stateMachine.on('state-changed', (transition: ConnectionStateTransition) => {
      this.emit('state-changed', transition);

      if (this.config.debug) {
        console.log(
          `[ConnectionManager] State: ${transition.from} → ${transition.to}`,
          transition.reason ? `(${transition.reason})` : ''
        );
      }
    });

    // Health monitor events
    this.healthMonitor.on('metrics', (metrics: ConnectionMetrics) => {
      this.currentMetrics = metrics;
      this.emit('metrics', metrics);

      // Check if should transition to degraded
      if (
        metrics.quality === ConnectionQuality.POOR &&
        this.stateMachine.is(ConnectionState.CONNECTED)
      ) {
        this.stateMachine.transition(ConnectionState.DEGRADED, 'Poor connection quality');
        this.emit('degraded', metrics);
      } else if (
        metrics.quality >= ConnectionQuality.GOOD &&
        this.stateMachine.is(ConnectionState.DEGRADED)
      ) {
        this.stateMachine.transition(ConnectionState.CONNECTED, 'Connection quality improved');
      }
    });

    this.healthMonitor.on('quality-degraded', (metrics: ConnectionMetrics) => {
      console.warn('[ConnectionManager] Connection quality degraded:', metrics.quality);
      this.emit('quality-degraded', metrics);
    });

    this.healthMonitor.on('peer-disconnected', (info: { id: string; type: string }) => {
      console.warn('[ConnectionManager] Peer disconnected:', info);
      // Don't immediately fail - might be temporary
    });

    this.healthMonitor.on('peer-failed', (info: { id: string; type: string }) => {
      console.error('[ConnectionManager] Peer connection failed:', info);
      this.handleConnectionFailure(FailureReason.ICE_FAILED);
    });

    this.healthMonitor.on('connection-failed', (info: { id: string; type: string }) => {
      console.error('[ConnectionManager] Connection failed:', info);
      this.handleConnectionFailure(FailureReason.NETWORK_ERROR);
    });

    // Reconnection engine events
    this.reconnectionEngine.on('retry-scheduled', (strategy) => {
      console.log(
        `[ConnectionManager] Retry scheduled: attempt ${strategy.attempt}/${strategy.maxAttempts} in ${strategy.delay}ms`
      );
      this.emit('retry-scheduled', strategy);
    });

    this.reconnectionEngine.on('retry', (strategy) => {
      console.log(`[ConnectionManager] Executing retry attempt ${strategy.attempt}`);
      this.reconnect(); // Execute reconnection
    });

    this.reconnectionEngine.on('max-retries-reached', (info) => {
      console.error('[ConnectionManager] Max retries reached:', info);
      this.emit('max-retries-reached', info);
    });

    this.reconnectionEngine.on('failed', (reason) => {
      console.error('[ConnectionManager] Reconnection engine failed:', reason);
      this.emit('reconnection-failed', reason);
    });

    // ICE manager events
    this.iceManager.on('connection-type-detected', (info) => {
      console.log('[ConnectionManager] Connection type:', info.type);
      this.emit('connection-type-detected', info);
    });

    this.iceManager.on('gathering-complete', (info) => {
      console.log('[ConnectionManager] ICE gathering complete:', info.total, 'candidates');
    });
  }

  /**
   * Register a peer connection for monitoring
   */
  registerPeerConnection(
    id: string,
    pc: RTCPeerConnection,
    type: 'publisher' | 'subscriber' = 'subscriber'
  ): void {
    console.log(`[ConnectionManager] Registering ${type} peer connection:`, id);

    // Register with health monitor
    this.healthMonitor.registerPeerConnection(id, pc, type);

    // Setup ICE handling
    this.iceManager.setupICEHandling(pc, (candidate) => {
      this.emit('ice-candidate', { id, candidate, type });
    });
  }

  /**
   * Unregister a peer connection
   */
  unregisterPeerConnection(id: string): void {
    console.log(`[ConnectionManager] Unregistering peer connection:`, id);
    this.healthMonitor.unregisterPeerConnection(id);
  }

  /**
   * Get current connection state
   */
  getState(): ConnectionState {
    return this.stateMachine.getCurrentState();
  }

  /**
   * Get current connection metrics
   */
  getMetrics(): ConnectionMetrics | null {
    return this.currentMetrics;
  }

  /**
   * Get connection quality
   */
  getQuality(): ConnectionQuality {
    return this.currentMetrics?.quality || ConnectionQuality.OFFLINE;
  }

  /**
   * Get retry status
   */
  getRetryStatus() {
    return this.reconnectionEngine.getStatus();
  }

  /**
   * Check if connected
   */
  isConnected(): boolean {
    return this.stateMachine.isHealthyState();
  }

  /**
   * Check if reconnecting
   */
  isReconnecting(): boolean {
    return this.stateMachine.is(ConnectionState.RECONNECTING);
  }

  /**
   * Get ICE configuration
   */
  getICEConfiguration(): RTCConfiguration {
    return this.iceManager.getConfiguration();
  }

  /**
   * Perform ICE restart on a peer connection
   */
  async performICERestart(pc: RTCPeerConnection): Promise<void> {
    console.log('[ConnectionManager] Performing ICE restart...');
    return this.iceManager.performICERestart(pc);
  }

  /**
   * Get state description for UI
   */
  getStateDescription(): string {
    return this.stateMachine.getStateDescription();
  }

  /**
   * Get state color for UI
   */
  getStateColor(): string {
    return this.stateMachine.getStateColor();
  }

  /**
   * Get debug information
   */
  getDebugInfo(): any {
    return {
      state: this.getState(),
      metrics: this.currentMetrics,
      retryStatus: this.reconnectionEngine.getStatus(),
      retryHistory: this.reconnectionEngine.getHistory(),
      stateHistory: this.stateMachine.getRecentHistory(10),
      registeredPeers: this.healthMonitor.getRegisteredPeers(),
    };
  }

  /**
   * Print debug state
   */
  printDebugState(): void {
    console.log('\n=== ConnectionManager Debug State ===');
    this.stateMachine.printTransitionDiagram();
    console.log('\nCurrent Metrics:', this.currentMetrics);
    console.log('\nRetry Status:', this.reconnectionEngine.getStatus());
    console.log('\nRegistered Peers:', this.healthMonitor.getRegisteredPeers());
    console.log('====================================\n');
  }

  /**
   * Cleanup and destroy
   */
  destroy(): void {
    console.log('[ConnectionManager] Destroying...');

    this.healthMonitor.destroy();
    this.reconnectionEngine.destroy();
    this.stateMachine.reset();
    this.removeAllListeners();

    this.isInitialized = false;
  }
}
