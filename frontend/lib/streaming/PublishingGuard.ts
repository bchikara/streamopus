/**
 * PublishingGuard - Prevents duplicate publishing attempts
 * Solves the MediaMTX "closing existing publisher" issue
 *
 * Usage:
 * - Check canPublish() before attempting to publish
 * - Call registerPublisher() after successful publish
 * - Call unregisterPublisher() when stopping
 */

interface PublisherEntry {
  publisherId: string;
  timestamp: number;
  isPublishing: boolean;
  streamPath: string;
}

class PublishingGuard {
  private activePublishers: Map<string, PublisherEntry> = new Map();
  private readonly PUBLISH_TIMEOUT = 10000; // 10 seconds
  private readonly STALE_TIMEOUT = 30000; // 30 seconds
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor() {
    // Start periodic cleanup of stale publishers
    this.startCleanup();
  }

  /**
   * Check if we can publish to this path
   * Returns false if there's an active publisher
   */
  canPublish(streamPath: string, publisherId: string = 'unknown'): boolean {
    const existing = this.activePublishers.get(streamPath);

    if (!existing) {
      console.log(`[PublishingGuard] ✅ Can publish to ${streamPath} (no existing publisher)`);
      return true;
    }

    // ✅ WEBRTC FIX: Check if same publisher (idempotent - allow same publisher to update)
    if (existing.publisherId === publisherId) {
      console.log(`[PublishingGuard] ✅ Same publisher (${publisherId}), updating timestamp`);
      existing.timestamp = Date.now();
      return true;
    }

    const age = Date.now() - existing.timestamp;

    // Check if existing publisher is stale (more lenient timeout for remounts)
    if (age > this.PUBLISH_TIMEOUT) {
      console.log(`[PublishingGuard] ⚠️ Existing publisher for ${streamPath} is stale (${age}ms old), allowing new publish`);
      this.activePublishers.delete(streamPath);
      return true;
    }

    // ✅ WEBRTC FIX: Block rapid duplicates (< 2s) to prevent race conditions
    // This fixes "self-view disappears" bug from concurrent join attempts
    if (age < 2000) {
      console.warn(`[PublishingGuard] ❌ BLOCKING duplicate publisher for ${streamPath} (${age}ms old) - too soon!`);
      console.warn(`[PublishingGuard]    Existing: ${existing.publisherId}, New: ${publisherId}`);
      return false; // ← Block instead of allowing override
    }

    // ✅ WEBRTC FIX: Allow override for stale connections (2-5s window)
    // Old connection likely dead, allow new one to take over
    if (age < 5000) {
      console.warn(`[PublishingGuard] ⚠️ Stale publisher for ${streamPath} (${age}ms old), allowing override`);
      this.activePublishers.delete(streamPath);
      return true;
    }

    // Check if existing publisher is still active
    if (existing.isPublishing) {
      console.warn(`[PublishingGuard] ❌ Already publishing to ${streamPath} (${existing.publisherId}), rejecting duplicate`);
      return false;
    }

    console.log(`[PublishingGuard] ✅ Can publish to ${streamPath} (existing publisher inactive)`);
    return true;
  }

  /**
   * Register a new publisher
   */
  registerPublisher(streamPath: string, publisherId: string): void {
    console.log(`[PublishingGuard] 📝 Registering publisher for ${streamPath}:`, publisherId);

    this.activePublishers.set(streamPath, {
      publisherId,
      timestamp: Date.now(),
      isPublishing: true,
      streamPath,
    });
  }

  /**
   * Mark publisher as stopped
   */
  unregisterPublisher(streamPath: string): void {
    const existing = this.activePublishers.get(streamPath);
    if (existing) {
      console.log(`[PublishingGuard] 🗑️ Unregistering publisher for ${streamPath}:`, existing.publisherId);
      this.activePublishers.delete(streamPath);
    } else {
      console.log(`[PublishingGuard] ⚠️ Attempted to unregister non-existent publisher: ${streamPath}`);
    }
  }

  /**
   * Update publisher timestamp (keep-alive)
   */
  updatePublisher(streamPath: string): void {
    const existing = this.activePublishers.get(streamPath);
    if (existing) {
      existing.timestamp = Date.now();
      console.log(`[PublishingGuard] 💓 Updated timestamp for ${streamPath}`);
    }
  }

  /**
   * Mark publisher as inactive (but don't remove)
   */
  markInactive(streamPath: string): void {
    const existing = this.activePublishers.get(streamPath);
    if (existing) {
      existing.isPublishing = false;
      console.log(`[PublishingGuard] ⏸️ Marked ${streamPath} as inactive`);
    }
  }

  /**
   * Force cleanup of all publishers
   */
  reset(): void {
    console.log('[PublishingGuard] 🔄 Resetting all publishers');
    this.activePublishers.clear();
  }

  /**
   * Get active publishers (for debugging)
   */
  getActivePublishers(): string[] {
    return Array.from(this.activePublishers.keys());
  }

  /**
   * Get publisher info
   */
  getPublisherInfo(streamPath: string): PublisherEntry | null {
    return this.activePublishers.get(streamPath) || null;
  }

  /**
   * Get all publisher info
   */
  getAllPublisherInfo(): PublisherEntry[] {
    return Array.from(this.activePublishers.values());
  }

  /**
   * Start periodic cleanup of stale publishers
   */
  private startCleanup(): void {
    this.cleanupInterval = setInterval(() => {
      this.cleanupStalePublishers();
    }, 30000); // Every 30 seconds
  }

  /**
   * Clean up stale publishers
   */
  private cleanupStalePublishers(): void {
    const now = Date.now();
    const stalePublishers: string[] = [];

    for (const [streamPath, entry] of this.activePublishers) {
      const age = now - entry.timestamp;
      if (age > this.STALE_TIMEOUT) {
        stalePublishers.push(streamPath);
      }
    }

    if (stalePublishers.length > 0) {
      console.log(`[PublishingGuard] 🧹 Cleaning up ${stalePublishers.length} stale publishers`);
      stalePublishers.forEach(path => this.activePublishers.delete(path));
    }
  }

  /**
   * Stop cleanup interval
   */
  destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    this.activePublishers.clear();
  }

  /**
   * Debug: Print current state
   */
  printState(): void {
    console.log('\n=== PublishingGuard State ===');
    console.log('Active Publishers:', this.activePublishers.size);

    if (this.activePublishers.size === 0) {
      console.log('(none)');
    } else {
      this.activePublishers.forEach((entry, path) => {
        const age = Date.now() - entry.timestamp;
        console.log(`  ${path}:`);
        console.log(`    ID: ${entry.publisherId}`);
        console.log(`    Active: ${entry.isPublishing}`);
        console.log(`    Age: ${age}ms`);
      });
    }
    console.log('============================\n');
  }
}

// Singleton instance
export const publishingGuard = new PublishingGuard();

// Export class for testing
export { PublishingGuard };
