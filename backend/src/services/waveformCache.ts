import Redis from 'ioredis';

// Initialize Redis client
const redis = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379'),
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  lazyConnect: false,
});

redis.on('connect', () => {
  console.log('✅ Redis connected for waveform caching');
});

redis.on('error', (error) => {
  console.error('❌ Redis connection error:', error);
});

/**
 * Waveform Cache Service
 * Provides Redis-based caching for waveform data
 *
 * Benefits:
 * - 1000x faster on cache hit (< 1ms vs 10s)
 * - Reduces CPU usage
 * - Better for editor timeline (loads instantly)
 * - Automatic expiration (24 hours TTL)
 */
export class WaveformCache {
  /**
   * Get waveform from cache
   * @param trackId Track ID (ObjectId or UUID)
   * @returns Waveform data array or null if not cached
   */
  static async get(trackId: string): Promise<number[] | null> {
    try {
      const key = `waveform:${trackId}`;
      const cached = await redis.get(key);

      if (!cached) {
        console.log(`⚠️  Waveform cache MISS for track ${trackId}`);
        return null;
      }

      const waveformData = JSON.parse(cached);
      console.log(`✅ Waveform cache HIT for track ${trackId} (${waveformData.length} points)`);

      return waveformData;
    } catch (error) {
      console.error('❌ Error getting waveform from cache:', error);
      return null; // Fail gracefully - will regenerate
    }
  }

  /**
   * Set waveform in cache
   * @param trackId Track ID (ObjectId or UUID)
   * @param waveformData Waveform amplitude array
   * @param ttl Time to live in seconds (default: 24 hours)
   */
  static async set(trackId: string, waveformData: number[], ttl: number = 86400): Promise<void> {
    try {
      const key = `waveform:${trackId}`;
      await redis.set(
        key,
        JSON.stringify(waveformData),
        'EX',
        ttl
      );

      console.log(`✅ Waveform cached for track ${trackId} (${waveformData.length} points, TTL: ${ttl}s)`);
    } catch (error) {
      console.error('❌ Error caching waveform:', error);
      // Don't throw - caching is optional
    }
  }

  /**
   * Invalidate (delete) cached waveform
   * Use when track is deleted or waveform needs regeneration
   * @param trackId Track ID (ObjectId or UUID)
   */
  static async invalidate(trackId: string): Promise<void> {
    try {
      const key = `waveform:${trackId}`;
      await redis.del(key);

      console.log(`🗑️  Waveform cache invalidated for track ${trackId}`);
    } catch (error) {
      console.error('❌ Error invalidating waveform cache:', error);
    }
  }

  /**
   * Get cache statistics
   * Useful for monitoring cache performance
   */
  static async getStats(): Promise<{
    totalKeys: number;
    memoryUsage: string;
  }> {
    try {
      // Count waveform keys
      const keys = await redis.keys('waveform:*');
      const totalKeys = keys.length;

      // Get memory info
      const info = await redis.info('memory');
      const memoryMatch = info.match(/used_memory_human:(.+)/);
      const memoryUsage = memoryMatch ? memoryMatch[1].trim() : 'unknown';

      return {
        totalKeys,
        memoryUsage,
      };
    } catch (error) {
      console.error('❌ Error getting cache stats:', error);
      return {
        totalKeys: 0,
        memoryUsage: 'unknown',
      };
    }
  }

  /**
   * Clear all waveform caches
   * Use with caution - only for maintenance/debugging
   */
  static async clearAll(): Promise<number> {
    try {
      const keys = await redis.keys('waveform:*');
      if (keys.length === 0) {
        console.log('ℹ️  No waveform caches to clear');
        return 0;
      }

      await redis.del(...keys);
      console.log(`🗑️  Cleared ${keys.length} waveform caches`);

      return keys.length;
    } catch (error) {
      console.error('❌ Error clearing waveform caches:', error);
      return 0;
    }
  }
}

// Export Redis client for advanced usage
export { redis };

console.log('✅ Waveform cache service initialized');
