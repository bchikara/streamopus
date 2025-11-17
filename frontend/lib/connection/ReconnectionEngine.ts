/**
 * ReconnectionEngine - Automatic reconnection with exponential backoff
 * Handles retry logic similar to Discord's reconnection system
 */

import { EventEmitter } from 'events';
import {
  ConnectionConfig,
  FailureReason,
  RetryStrategy,
} from './types';

export class ReconnectionEngine extends EventEmitter {
  private retryTimeout: NodeJS.Timeout | null = null;
  private retryCount = 0;
  private maxRetries: number;
  private baseDelay: number;
  private maxDelay: number;
  private isRetrying = false;
  private lastFailureReason: FailureReason = FailureReason.UNKNOWN;
  private retryHistory: Array<{
    attempt: number;
    reason: FailureReason;
    timestamp: Date;
    success: boolean;
  }> = [];

  constructor(config: ConnectionConfig) {
    super();
    this.maxRetries = config.maxRetries || 5;
    this.baseDelay = config.initialRetryDelay || 1000;
    this.maxDelay = config.maxRetryDelay || 30000;
  }

  /**
   * Schedule a retry attempt
   */
  scheduleRetry(reason: FailureReason = FailureReason.UNKNOWN): void {
    if (this.isRetrying) {
      console.warn('[ReconnectionEngine] Already retrying, skipping duplicate schedule');
      return;
    }

    if (this.retryCount >= this.maxRetries) {
      console.error('[ReconnectionEngine] Max retries reached');
      this.emit('max-retries-reached', {
        attempts: this.retryCount,
        reason: this.lastFailureReason,
      });
      this.emit('failed', this.lastFailureReason);
      return;
    }

    this.isRetrying = true;
    this.lastFailureReason = reason;

    // Calculate delay with exponential backoff
    const delay = this.calculateDelay(this.retryCount);

    console.log(
      `[ReconnectionEngine] Scheduling retry ${this.retryCount + 1}/${this.maxRetries} in ${delay}ms (reason: ${reason})`
    );

    this.emit('retry-scheduled', {
      attempt: this.retryCount + 1,
      maxAttempts: this.maxRetries,
      delay,
      reason,
    } as RetryStrategy);

    this.retryTimeout = setTimeout(() => {
      this.retryCount++;
      this.isRetrying = false;

      console.log(
        `[ReconnectionEngine] Executing retry attempt ${this.retryCount}/${this.maxRetries}`
      );

      this.emit('retry', {
        attempt: this.retryCount,
        maxAttempts: this.maxRetries,
        nextDelay: this.calculateDelay(this.retryCount),
        reason: this.lastFailureReason,
      } as RetryStrategy);
    }, delay);
  }

  /**
   * Calculate delay with exponential backoff and jitter
   */
  private calculateDelay(attempt: number): number {
    // Exponential backoff: baseDelay * 2^attempt
    const exponentialDelay = this.baseDelay * Math.pow(2, attempt);

    // Add jitter (randomness) to prevent thundering herd
    const jitter = Math.random() * 0.3 * exponentialDelay; // ±30% jitter

    // Cap at max delay
    const delay = Math.min(exponentialDelay + jitter, this.maxDelay);

    return Math.round(delay);
  }

  /**
   * Cancel pending retry
   */
  cancel(): void {
    if (this.retryTimeout) {
      clearTimeout(this.retryTimeout);
      this.retryTimeout = null;
    }

    if (this.isRetrying) {
      console.log('[ReconnectionEngine] Cancelled pending retry');
      this.isRetrying = false;
      this.emit('retry-cancelled', {
        attempt: this.retryCount,
      });
    }
  }

  /**
   * Reset retry counter (call after successful connection)
   */
  reset(): void {
    this.cancel();
    this.retryCount = 0;
    this.lastFailureReason = FailureReason.UNKNOWN;
    this.isRetrying = false;

    console.log('[ReconnectionEngine] Reset - ready for new connection');
  }

  /**
   * Mark retry as successful
   */
  markSuccess(): void {
    this.retryHistory.push({
      attempt: this.retryCount,
      reason: this.lastFailureReason,
      timestamp: new Date(),
      success: true,
    });

    console.log('[ReconnectionEngine] ✅ Retry successful');
    this.reset();
    this.emit('retry-success', { attempt: this.retryCount });
  }

  /**
   * Mark retry as failed
   */
  markFailure(reason: FailureReason): void {
    this.retryHistory.push({
      attempt: this.retryCount,
      reason,
      timestamp: new Date(),
      success: false,
    });

    console.log('[ReconnectionEngine] ❌ Retry failed:', reason);
    this.emit('retry-failure', { attempt: this.retryCount, reason });

    // Schedule next retry if not at max
    if (this.retryCount < this.maxRetries) {
      this.scheduleRetry(reason);
    } else {
      this.emit('failed', reason);
    }
  }

  /**
   * Get current retry status
   */
  getStatus(): RetryStrategy {
    return {
      attempt: this.retryCount,
      maxAttempts: this.maxRetries,
      nextDelay: this.calculateDelay(this.retryCount),
      reason: this.lastFailureReason,
    };
  }

  /**
   * Check if currently retrying
   */
  isCurrentlyRetrying(): boolean {
    return this.isRetrying;
  }

  /**
   * Get retry count
   */
  getRetryCount(): number {
    return this.retryCount;
  }

  /**
   * Get retry history
   */
  getHistory(): Array<{
    attempt: number;
    reason: FailureReason;
    timestamp: Date;
    success: boolean;
  }> {
    return [...this.retryHistory];
  }

  /**
   * Get success rate
   */
  getSuccessRate(): number {
    if (this.retryHistory.length === 0) {
      return 0;
    }

    const successCount = this.retryHistory.filter((r) => r.success).length;
    return successCount / this.retryHistory.length;
  }

  /**
   * Get average time between failures
   */
  getAverageFailureInterval(): number {
    if (this.retryHistory.length < 2) {
      return 0;
    }

    const failures = this.retryHistory.filter((r) => !r.success);
    if (failures.length < 2) {
      return 0;
    }

    let totalInterval = 0;
    for (let i = 1; i < failures.length; i++) {
      const interval =
        failures[i].timestamp.getTime() - failures[i - 1].timestamp.getTime();
      totalInterval += interval;
    }

    return totalInterval / (failures.length - 1);
  }

  /**
   * Should we use aggressive retry? (faster retries)
   */
  shouldUseAggressiveRetry(): boolean {
    // Use aggressive retry if:
    // 1. Recent connection was stable (few failures)
    // 2. Failure is network-related (not auth, etc.)

    const recentFailures = this.retryHistory
      .slice(-5)
      .filter((r) => !r.success).length;

    const isNetworkFailure =
      this.lastFailureReason === FailureReason.NETWORK_ERROR ||
      this.lastFailureReason === FailureReason.ICE_FAILED ||
      this.lastFailureReason === FailureReason.TIMEOUT;

    return recentFailures <= 2 && isNetworkFailure;
  }

  /**
   * Get recommended action based on failure pattern
   */
  getRecommendedAction(): string {
    const successRate = this.getSuccessRate();
    const recentFailures = this.retryHistory.slice(-3);

    // All recent attempts failed
    if (recentFailures.length >= 3 && recentFailures.every((r) => !r.success)) {
      return 'persistent-failure'; // Might need user intervention
    }

    // Good success rate, temporary issue
    if (successRate > 0.7) {
      return 'keep-retrying'; // Should recover automatically
    }

    // Poor success rate
    if (successRate < 0.3) {
      return 'check-network'; // Likely network issue
    }

    return 'continue-monitoring';
  }

  /**
   * Cleanup
   */
  destroy(): void {
    this.cancel();
    this.retryHistory = [];
    this.removeAllListeners();
  }
}
