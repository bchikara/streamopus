/**
 * StabilityTracker.ts
 *
 * Tracks connection stability to prevent reconnection spam
 * on unstable networks
 *
 * Problem:
 * - Unstable networks cause rapid connect/disconnect cycles
 * - User sees constant "Reconnecting..." notifications
 * - System wastes resources on pointless reconnection attempts
 *
 * Solution:
 * - Track failure patterns over time
 * - Require N consecutive failures before reconnecting
 * - Debounce notifications to reduce noise
 * - Ignore transient hiccups
 *
 * Based on Discord/Zoom reconnection patterns
 */

export interface StabilityConfig {
  failureWindow?: number;              // Time window for counting failures (ms, default: 30000)
  consecutiveThreshold?: number;       // Consecutive failures needed to trigger (default: 3)
  debounceDelay?: number;              // Delay before showing "Reconnecting..." (ms, default: 1000)
  recoveryWindow?: number;             // Time to consider connection "stable" (ms, default: 10000)
  maxFailuresPerWindow?: number;       // Max failures allowed in window (default: 5)

  onUnstableConnection?: () => void;
  onStableConnection?: () => void;
  onReconnectRecommended?: (reason: string) => void;
}

interface ResolvedStabilityConfig {
  failureWindow: number;
  consecutiveThreshold: number;
  debounceDelay: number;
  recoveryWindow: number;
  maxFailuresPerWindow: number;
  onUnstableConnection?: () => void;
  onStableConnection?: () => void;
  onReconnectRecommended?: (reason: string) => void;
}

interface FailureEvent {
  timestamp: number;
  reason: string;
}

interface RecoveryEvent {
  timestamp: number;
}

/**
 * StabilityTracker
 *
 * Tracks connection failures and determines when to reconnect
 */
export class StabilityTracker {
  private config: ResolvedStabilityConfig;

  // Failure tracking
  private failures: FailureEvent[] = [];
  private consecutiveFailures = 0;
  private lastFailureTime = 0;

  // Recovery tracking
  private recoveries: RecoveryEvent[] = [];
  private lastRecoveryTime = 0;
  private isStable = true;

  // Debouncing
  private notificationDebounceTimer: NodeJS.Timeout | null = null;
  private pendingNotification: string | null = null;

  constructor(config?: Partial<StabilityConfig>) {
    this.config = {
      failureWindow: config?.failureWindow ?? 30000,           // 30 seconds
      consecutiveThreshold: config?.consecutiveThreshold ?? 3, // 3 consecutive failures
      debounceDelay: config?.debounceDelay ?? 1000,            // 1 second delay
      recoveryWindow: config?.recoveryWindow ?? 10000,         // 10 seconds stable
      maxFailuresPerWindow: config?.maxFailuresPerWindow ?? 5, // 5 failures max
      onUnstableConnection: config?.onUnstableConnection,
      onStableConnection: config?.onStableConnection,
      onReconnectRecommended: config?.onReconnectRecommended
    };

    console.log('[StabilityTracker] Initialized:', this.config);
  }

  /**
   * Record a connection failure
   * Returns true if reconnection is recommended
   */
  recordFailure(reason: string): boolean {
    const now = Date.now();

    // Add to failure list
    this.failures.push({
      timestamp: now,
      reason
    });

    // Clean old failures outside window
    this.failures = this.failures.filter(
      f => now - f.timestamp < this.config.failureWindow
    );

    // Track consecutive failures
    if (now - this.lastFailureTime < 5000) {
      // Within 5 seconds of last failure - count as consecutive
      this.consecutiveFailures++;
    } else {
      // Gap > 5 seconds - reset consecutive counter
      this.consecutiveFailures = 1;
    }

    this.lastFailureTime = now;

    console.log('[StabilityTracker] ⚠️ Failure recorded:', {
      reason,
      consecutiveFailures: this.consecutiveFailures,
      totalInWindow: this.failures.length,
      timeSinceLastFailure: now - this.lastFailureTime
    });

    // Check if connection became unstable
    if (this.isStable && this.isConnectionUnstable()) {
      this.isStable = false;
      console.warn('[StabilityTracker] 🔴 Connection became UNSTABLE');
      if (this.config.onUnstableConnection) {
        this.config.onUnstableConnection();
      }
    }

    // Determine if reconnection is recommended
    const shouldReconnect = this.shouldReconnect();

    if (shouldReconnect) {
      // Debounce notification to avoid spam
      this.debounceNotification(reason);
    }

    return shouldReconnect;
  }

  /**
   * Record a successful recovery
   */
  recordRecovery(): void {
    const now = Date.now();

    this.recoveries.push({
      timestamp: now
    });

    // Clean old recoveries
    this.recoveries = this.recoveries.filter(
      r => now - r.timestamp < this.config.recoveryWindow
    );

    this.lastRecoveryTime = now;
    this.consecutiveFailures = 0; // Reset consecutive counter on recovery

    console.log('[StabilityTracker] ✅ Recovery recorded:', {
      recoveriesInWindow: this.recoveries.length,
      timeSinceLastRecovery: now - this.lastRecoveryTime
    });

    // Check if connection stabilized
    if (!this.isStable && this.isConnectionStable()) {
      this.isStable = true;
      console.log('[StabilityTracker] 🟢 Connection became STABLE');
      if (this.config.onStableConnection) {
        this.config.onStableConnection();
      }
    }

    // Clear any pending notifications
    if (this.notificationDebounceTimer) {
      clearTimeout(this.notificationDebounceTimer);
      this.notificationDebounceTimer = null;
      this.pendingNotification = null;
    }
  }

  /**
   * Determine if reconnection should be attempted
   * Implements hysteresis to prevent reconnection spam
   */
  private shouldReconnect(): boolean {
    // Check 1: Consecutive failures threshold
    if (this.consecutiveFailures >= this.config.consecutiveThreshold) {
      console.log('[StabilityTracker] 🔄 Reconnect recommended: consecutive failures threshold met');
      return true;
    }

    // Check 2: Too many failures in time window
    if (this.failures.length >= this.config.maxFailuresPerWindow) {
      console.log('[StabilityTracker] 🔄 Reconnect recommended: too many failures in window');
      return true;
    }

    // Check 3: Pattern indicates persistent issue
    // (Multiple failures with consistent timing suggests ongoing problem)
    if (this.failures.length >= 3) {
      const intervals: number[] = [];
      for (let i = 1; i < this.failures.length; i++) {
        intervals.push(this.failures[i].timestamp - this.failures[i - 1].timestamp);
      }

      // Check if failures are evenly spaced (indicates persistent issue)
      const avgInterval = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const variance = intervals.reduce((sum, interval) => {
        return sum + Math.pow(interval - avgInterval, 2);
      }, 0) / intervals.length;

      const stdDev = Math.sqrt(variance);

      // Low variance = regular pattern = persistent issue
      if (stdDev < 2000) { // Less than 2 second variance
        console.log('[StabilityTracker] 🔄 Reconnect recommended: persistent failure pattern detected');
        return true;
      }
    }

    // Don't reconnect yet - might be transient
    console.log('[StabilityTracker] ⏸️ Reconnect NOT recommended: likely transient issue');
    return false;
  }

  /**
   * Check if connection is unstable
   */
  private isConnectionUnstable(): boolean {
    return this.failures.length >= 2 || this.consecutiveFailures >= 2;
  }

  /**
   * Check if connection is stable
   * Requires sustained period without failures
   */
  private isConnectionStable(): boolean {
    const now = Date.now();

    // No failures in recovery window = stable
    if (this.failures.length === 0) {
      return true;
    }

    // No recent failures (last failure was > recovery window ago)
    const lastFailure = this.failures[this.failures.length - 1];
    if (now - lastFailure.timestamp > this.config.recoveryWindow) {
      return true;
    }

    return false;
  }

  /**
   * Debounce reconnection notification to reduce spam
   */
  private debounceNotification(reason: string): void {
    // Store the reason
    this.pendingNotification = reason;

    // Clear existing timer
    if (this.notificationDebounceTimer) {
      clearTimeout(this.notificationDebounceTimer);
    }

    // Set new timer
    this.notificationDebounceTimer = setTimeout(() => {
      if (this.pendingNotification && this.config.onReconnectRecommended) {
        console.log('[StabilityTracker] 📢 Notifying: reconnect recommended');
        this.config.onReconnectRecommended(this.pendingNotification);
      }
      this.pendingNotification = null;
      this.notificationDebounceTimer = null;
    }, this.config.debounceDelay);
  }

  /**
   * Get current stability status
   */
  getStatus(): {
    isStable: boolean;
    consecutiveFailures: number;
    failuresInWindow: number;
    timeSinceLastFailure: number;
    timeSinceLastRecovery: number;
  } {
    const now = Date.now();

    return {
      isStable: this.isStable,
      consecutiveFailures: this.consecutiveFailures,
      failuresInWindow: this.failures.length,
      timeSinceLastFailure: this.lastFailureTime > 0 ? now - this.lastFailureTime : -1,
      timeSinceLastRecovery: this.lastRecoveryTime > 0 ? now - this.lastRecoveryTime : -1
    };
  }

  /**
   * Get failure history
   */
  getFailureHistory(): FailureEvent[] {
    return [...this.failures];
  }

  /**
   * Get failure rate (failures per minute)
   */
  getFailureRate(): number {
    if (this.failures.length === 0) return 0;

    const now = Date.now();
    const oldestFailure = this.failures[0];
    const timeSpan = now - oldestFailure.timestamp;

    if (timeSpan === 0) return 0;

    // Calculate failures per minute
    return (this.failures.length / timeSpan) * 60000;
  }

  /**
   * Check if network appears unstable
   */
  isNetworkUnstable(): boolean {
    return !this.isStable;
  }

  /**
   * Reset tracker (when manually disconnecting, etc.)
   */
  reset(): void {
    console.log('[StabilityTracker] 🔄 Reset');

    this.failures = [];
    this.recoveries = [];
    this.consecutiveFailures = 0;
    this.lastFailureTime = 0;
    this.lastRecoveryTime = 0;
    this.isStable = true;

    if (this.notificationDebounceTimer) {
      clearTimeout(this.notificationDebounceTimer);
      this.notificationDebounceTimer = null;
    }

    this.pendingNotification = null;
  }

  /**
   * Get recommendation for user action
   */
  getRecommendation(): {
    action: 'wait' | 'reconnect' | 'check_network' | 'contact_support';
    message: string;
  } {
    const status = this.getStatus();

    // Very unstable - likely network issue
    if (status.failuresInWindow >= 5) {
      return {
        action: 'check_network',
        message: 'Connection very unstable. Please check your internet connection.'
      };
    }

    // Moderate instability - try reconnecting
    if (status.consecutiveFailures >= 3) {
      return {
        action: 'reconnect',
        message: 'Connection lost. Attempting to reconnect...'
      };
    }

    // Single failure - wait and see
    if (status.consecutiveFailures === 1) {
      return {
        action: 'wait',
        message: 'Temporary connection issue. Monitoring...'
      };
    }

    // Stable
    return {
      action: 'wait',
      message: 'Connection stable'
    };
  }

  /**
   * Debug: Print current state
   */
  printState(): void {
    const status = this.getStatus();
    const recommendation = this.getRecommendation();

    console.log('=== Stability Tracker State ===');
    console.log(`Stable: ${status.isStable ? 'YES' : 'NO'}`);
    console.log(`Consecutive failures: ${status.consecutiveFailures}`);
    console.log(`Failures in window: ${status.failuresInWindow}`);
    console.log(`Failure rate: ${this.getFailureRate().toFixed(2)} per minute`);
    console.log(`Time since last failure: ${status.timeSinceLastFailure}ms`);
    console.log(`Time since last recovery: ${status.timeSinceLastRecovery}ms`);
    console.log(`Recommendation: ${recommendation.action}`);
    console.log(`Message: ${recommendation.message}`);
    console.log('================================');

    if (this.failures.length > 0) {
      console.log('Recent failures:');
      this.failures.forEach((f, i) => {
        console.log(`  ${i + 1}. ${f.reason} (${new Date(f.timestamp).toLocaleTimeString()})`);
      });
    }
  }
}

/**
 * Helper: Create stability tracker with Discord-like settings
 */
export function createDiscordStyleStabilityTracker(callbacks?: {
  onUnstableConnection?: () => void;
  onStableConnection?: () => void;
  onReconnectRecommended?: (reason: string) => void;
}): StabilityTracker {
  return new StabilityTracker({
    failureWindow: 30000,        // 30 second window
    consecutiveThreshold: 3,     // 3 consecutive failures
    debounceDelay: 1000,         // 1 second debounce
    recoveryWindow: 10000,       // 10 seconds to consider stable
    maxFailuresPerWindow: 5,     // Max 5 failures in 30 seconds
    ...callbacks
  });
}
