/**
 * Publisher Registry Service
 *
 * Tracks active WebRTC publishers to prevent conflicts when users reconnect.
 *
 * Problem: When a user reconnects, their new WHIP request can conflict with
 * an existing publisher, causing MediaMTX to close the old one.
 *
 * Solution: Track all active publishers and cleanup before creating new ones.
 */

interface PublisherInfo {
  sessionId: string;
  userId: string;
  streamType: string;
  connectionId: string; // Unique ID for this connection
  streamPath: string;   // MediaMTX stream path
  createdAt: Date;
  lastHealthCheck?: Date;
}

export class PublisherRegistry {
  // Map: streamPath -> PublisherInfo
  private publishers: Map<string, PublisherInfo> = new Map();

  // Map: connectionId -> streamPath (for quick lookup)
  private connectionToPath: Map<string, string> = new Map();

  /**
   * Register a new publisher
   * Returns true if registration successful, false if conflict detected
   */
  registerPublisher(info: Omit<PublisherInfo, 'createdAt'>): {
    success: boolean;
    conflict?: PublisherInfo;
    action: 'registered' | 'replaced' | 'rejected';
  } {
    const { streamPath, connectionId } = info;

    console.log(`📝 [PublisherRegistry] Registering publisher:`, {
      streamPath,
      connectionId,
      userId: info.userId,
      streamType: info.streamType,
    });

    // Check if this connection ID already has a publisher
    const existingPath = this.connectionToPath.get(connectionId);
    if (existingPath) {
      console.warn(`⚠️ [PublisherRegistry] Connection ${connectionId} already has publisher at ${existingPath}`);
      // Same connection, same path = duplicate request (reject)
      if (existingPath === streamPath) {
        return {
          success: false,
          conflict: this.publishers.get(existingPath),
          action: 'rejected',
        };
      }
    }

    // Check if stream path already has a publisher
    const existingPublisher = this.publishers.get(streamPath);
    if (existingPublisher) {
      console.warn(`⚠️ [PublisherRegistry] Stream path ${streamPath} already has publisher:`, existingPublisher);

      // If it's the same user reconnecting, replace the old publisher
      if (existingPublisher.userId === info.userId) {
        console.log(`🔄 [PublisherRegistry] Replacing old publisher for same user`);
        this.unregisterPublisher(existingPublisher.connectionId);
      } else {
        // Different user trying to publish to same path (shouldn't happen)
        console.error(`❌ [PublisherRegistry] Different user trying to publish to same path!`);
        return {
          success: false,
          conflict: existingPublisher,
          action: 'rejected',
        };
      }
    }

    // Register new publisher
    const publisherInfo: PublisherInfo = {
      ...info,
      createdAt: new Date(),
      lastHealthCheck: new Date(),
    };

    this.publishers.set(streamPath, publisherInfo);
    this.connectionToPath.set(connectionId, streamPath);

    console.log(`✅ [PublisherRegistry] Publisher registered successfully`);
    console.log(`📊 [PublisherRegistry] Total active publishers: ${this.publishers.size}`);

    return {
      success: true,
      action: existingPublisher ? 'replaced' : 'registered',
    };
  }

  /**
   * Unregister a publisher by connection ID
   */
  unregisterPublisher(connectionId: string): boolean {
    const streamPath = this.connectionToPath.get(connectionId);
    if (!streamPath) {
      console.warn(`⚠️ [PublisherRegistry] No publisher found for connection ${connectionId}`);
      return false;
    }

    const publisherInfo = this.publishers.get(streamPath);
    if (publisherInfo) {
      console.log(`🗑️ [PublisherRegistry] Unregistering publisher:`, {
        streamPath,
        connectionId,
        userId: publisherInfo.userId,
        streamType: publisherInfo.streamType,
        duration: Date.now() - publisherInfo.createdAt.getTime(),
      });
    }

    this.publishers.delete(streamPath);
    this.connectionToPath.delete(connectionId);

    console.log(`📊 [PublisherRegistry] Total active publishers: ${this.publishers.size}`);
    return true;
  }

  /**
   * Unregister all publishers for a user
   */
  unregisterUserPublishers(userId: string): number {
    let count = 0;

    for (const [streamPath, info] of this.publishers.entries()) {
      if (info.userId === userId) {
        this.connectionToPath.delete(info.connectionId);
        this.publishers.delete(streamPath);
        count++;

        console.log(`🗑️ [PublisherRegistry] Unregistered publisher for user ${userId}:`, {
          streamPath,
          streamType: info.streamType,
        });
      }
    }

    if (count > 0) {
      console.log(`📊 [PublisherRegistry] Unregistered ${count} publishers for user ${userId}`);
      console.log(`📊 [PublisherRegistry] Total active publishers: ${this.publishers.size}`);
    }

    return count;
  }

  /**
   * Get publisher info by stream path
   */
  getPublisher(streamPath: string): PublisherInfo | undefined {
    return this.publishers.get(streamPath);
  }

  /**
   * Get publisher info by connection ID
   */
  getPublisherByConnection(connectionId: string): PublisherInfo | undefined {
    const streamPath = this.connectionToPath.get(connectionId);
    return streamPath ? this.publishers.get(streamPath) : undefined;
  }

  /**
   * Get all publishers for a user
   */
  getUserPublishers(userId: string): PublisherInfo[] {
    const publishers: PublisherInfo[] = [];
    for (const info of this.publishers.values()) {
      if (info.userId === userId) {
        publishers.push(info);
      }
    }
    return publishers;
  }

  /**
   * Check if a stream path is available
   */
  isPathAvailable(streamPath: string): boolean {
    return !this.publishers.has(streamPath);
  }

  /**
   * Update health check timestamp
   */
  updateHealthCheck(connectionId: string): boolean {
    const streamPath = this.connectionToPath.get(connectionId);
    if (!streamPath) return false;

    const publisher = this.publishers.get(streamPath);
    if (!publisher) return false;

    publisher.lastHealthCheck = new Date();
    return true;
  }

  /**
   * Clean up stale publishers (no health check in last 30 seconds)
   */
  cleanupStalePublishers(): number {
    const now = Date.now();
    const staleThreshold = 30000; // 30 seconds
    let count = 0;

    for (const [streamPath, info] of this.publishers.entries()) {
      const lastCheck = info.lastHealthCheck?.getTime() || info.createdAt.getTime();
      if (now - lastCheck > staleThreshold) {
        console.log(`🧹 [PublisherRegistry] Cleaning up stale publisher:`, {
          streamPath,
          connectionId: info.connectionId,
          userId: info.userId,
          lastHealthCheck: info.lastHealthCheck || info.createdAt,
          age: now - lastCheck,
        });

        this.connectionToPath.delete(info.connectionId);
        this.publishers.delete(streamPath);
        count++;
      }
    }

    if (count > 0) {
      console.log(`🧹 [PublisherRegistry] Cleaned up ${count} stale publishers`);
      console.log(`📊 [PublisherRegistry] Total active publishers: ${this.publishers.size}`);
    }

    return count;
  }

  /**
   * Get all active publishers (for debugging)
   */
  getAllPublishers(): PublisherInfo[] {
    return Array.from(this.publishers.values());
  }

  /**
   * Get registry stats
   */
  getStats() {
    return {
      totalPublishers: this.publishers.size,
      totalConnections: this.connectionToPath.size,
      publishers: this.getAllPublishers().map(p => ({
        streamPath: p.streamPath,
        userId: p.userId,
        streamType: p.streamType,
        connectionId: p.connectionId,
        age: Date.now() - p.createdAt.getTime(),
        lastHealthCheck: p.lastHealthCheck ? Date.now() - p.lastHealthCheck.getTime() : null,
      })),
    };
  }
}

// Singleton instance
export default new PublisherRegistry();
