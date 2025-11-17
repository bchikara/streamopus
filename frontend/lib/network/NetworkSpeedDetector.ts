/**
 * Network Speed Detector
 *
 * Detects user's network speed and suggests optimal quality settings
 * for recording and streaming.
 *
 * Uses multiple methods:
 * 1. Network Information API (if available)
 * 2. Download speed test
 * 3. Upload speed test (via small file upload)
 */

import { RecordingQuality } from '@/types/recording';

export interface NetworkSpeedResult {
  downloadSpeedMbps: number;
  uploadSpeedMbps: number;
  latencyMs: number;
  quality: 'excellent' | 'good' | 'fair' | 'poor';
  suggestedRecordingQuality: RecordingQuality;
  suggestedStreamingQuality: '1080p' | '720p' | '480p';
  canRecord4K: boolean;
  canRecord1080p: boolean;
  canStream1080p: boolean;
  effectiveType?: 'slow-2g' | '2g' | '3g' | '4g'; // From Navigator.connection
}

export class NetworkSpeedDetector {
  private testFileSize = 500 * 1024; // 500 KB test file
  private testDuration = 3000; // 3 seconds max test duration

  /**
   * Detect network speed and return recommendations
   */
  async detect(): Promise<NetworkSpeedResult> {
    console.log('[NetworkSpeedDetector] Starting network speed detection...');

    // Try to get quick estimates from Network Information API first
    const navigatorConnection = this.getNavigatorConnection();

    // Run download speed test
    const downloadSpeed = await this.measureDownloadSpeed();

    // Run upload speed test
    const uploadSpeed = await this.measureUploadSpeed();

    // Measure latency
    const latency = await this.measureLatency();

    // Determine quality
    const quality = this.determineQuality(downloadSpeed, uploadSpeed, latency);

    // Generate recommendations
    const recommendations = this.generateRecommendations(
      downloadSpeed,
      uploadSpeed,
      quality
    );

    const result: NetworkSpeedResult = {
      downloadSpeedMbps: downloadSpeed,
      uploadSpeedMbps: uploadSpeed,
      latencyMs: latency,
      quality,
      ...recommendations,
      effectiveType: navigatorConnection?.effectiveType
    };

    console.log('[NetworkSpeedDetector] Detection complete:', result);

    return result;
  }

  /**
   * Get Navigator.connection if available
   */
  private getNavigatorConnection(): any {
    if (typeof navigator !== 'undefined') {
      return (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
    }
    return null;
  }

  /**
   * Measure download speed
   */
  private async measureDownloadSpeed(): Promise<number> {
    try {
      // Use a small image or test file
      // For now, we'll use a timestamp-busting request to our own server
      const testUrl = `${window.location.origin}/favicon.ico?t=${Date.now()}`;
      const startTime = performance.now();

      const response = await fetch(testUrl, {
        cache: 'no-store',
        method: 'GET'
      });

      if (!response.ok) {
        console.warn('[NetworkSpeedDetector] Download test failed');
        return 0;
      }

      const blob = await response.blob();
      const endTime = performance.now();

      const durationSeconds = (endTime - startTime) / 1000;
      const fileSizeBytes = blob.size;
      const speedBps = (fileSizeBytes * 8) / durationSeconds; // bits per second
      const speedMbps = speedBps / (1024 * 1024); // megabits per second

      console.log('[NetworkSpeedDetector] Download speed:', {
        size: fileSizeBytes,
        duration: durationSeconds,
        speedMbps: speedMbps.toFixed(2)
      });

      return Math.max(0, speedMbps);
    } catch (error) {
      console.error('[NetworkSpeedDetector] Download speed test failed:', error);
      return 0;
    }
  }

  /**
   * Measure upload speed
   * Note: This requires a backend endpoint to accept test uploads
   */
  private async measureUploadSpeed(): Promise<number> {
    try {
      // Create a small blob to upload (100 KB)
      const testData = new Blob([new ArrayBuffer(100 * 1024)]);
      const formData = new FormData();
      formData.append('test', testData, 'speed-test.bin');

      const startTime = performance.now();

      // Try to upload to a test endpoint (will fail gracefully if not available)
      const response = await fetch('/api/network-test/upload', {
        method: 'POST',
        body: formData,
        signal: AbortSignal.timeout(this.testDuration)
      }).catch(() => null);

      if (!response || !response.ok) {
        console.warn('[NetworkSpeedDetector] Upload test endpoint not available, estimating...');
        // Estimate upload as 70% of download (typical for most connections)
        return 0;
      }

      const endTime = performance.now();
      const durationSeconds = (endTime - startTime) / 1000;
      const fileSizeBytes = testData.size;
      const speedBps = (fileSizeBytes * 8) / durationSeconds;
      const speedMbps = speedBps / (1024 * 1024);

      console.log('[NetworkSpeedDetector] Upload speed:', {
        size: fileSizeBytes,
        duration: durationSeconds,
        speedMbps: speedMbps.toFixed(2)
      });

      return Math.max(0, speedMbps);
    } catch (error) {
      console.warn('[NetworkSpeedDetector] Upload speed test failed:', error);
      return 0;
    }
  }

  /**
   * Measure latency (ping)
   */
  private async measureLatency(): Promise<number> {
    try {
      const startTime = performance.now();

      await fetch(`${window.location.origin}/favicon.ico?t=${Date.now()}`, {
        method: 'HEAD',
        cache: 'no-store'
      });

      const endTime = performance.now();
      const latency = endTime - startTime;

      console.log('[NetworkSpeedDetector] Latency:', latency.toFixed(2), 'ms');

      return latency;
    } catch (error) {
      console.error('[NetworkSpeedDetector] Latency test failed:', error);
      return 999; // High latency fallback
    }
  }

  /**
   * Determine overall network quality
   */
  private determineQuality(
    downloadMbps: number,
    uploadMbps: number,
    latencyMs: number
  ): 'excellent' | 'good' | 'fair' | 'poor' {
    // Excellent: Fast speed, low latency
    if (downloadMbps >= 50 && uploadMbps >= 10 && latencyMs < 50) {
      return 'excellent';
    }

    // Good: Decent speed for HD streaming
    if (downloadMbps >= 20 && uploadMbps >= 5 && latencyMs < 100) {
      return 'good';
    }

    // Fair: Can handle SD streaming
    if (downloadMbps >= 5 && uploadMbps >= 2 && latencyMs < 200) {
      return 'fair';
    }

    // Poor: Slow connection
    return 'poor';
  }

  /**
   * Generate quality recommendations based on network speed
   */
  private generateRecommendations(
    downloadMbps: number,
    uploadMbps: number,
    quality: NetworkSpeedResult['quality']
  ): Pick<NetworkSpeedResult,
    'suggestedRecordingQuality' |
    'suggestedStreamingQuality' |
    'canRecord4K' |
    'canRecord1080p' |
    'canStream1080p'
  > {
    // 4K recording requires: 20 Mbps upload (for "during" upload) or any speed (for "after" upload)
    // 1080p recording requires: 8 Mbps upload (for "during") or any speed (for "after")
    // For streaming: Need sufficient upload bandwidth

    const canRecord4K = true; // Always can record 4K locally
    const canRecord1080p = true; // Always can record 1080p locally
    const canStream1080p = uploadMbps >= 5; // Need 5 Mbps to stream 1080p

    let suggestedRecordingQuality: RecordingQuality;
    let suggestedStreamingQuality: '1080p' | '720p' | '480p';

    switch (quality) {
      case 'excellent':
        // Fast connection - can handle 4K recording and 1080p streaming
        suggestedRecordingQuality = '4k';
        suggestedStreamingQuality = '1080p';
        break;

      case 'good':
        // Good connection - 1080p recording and 720p streaming
        suggestedRecordingQuality = '1080p';
        suggestedStreamingQuality = '720p';
        break;

      case 'fair':
        // Fair connection - 720p recording and 480p streaming
        suggestedRecordingQuality = '720p';
        suggestedStreamingQuality = '480p';
        break;

      case 'poor':
        // Poor connection - 480p for both
        suggestedRecordingQuality = '480p';
        suggestedStreamingQuality = '480p';
        break;
    }

    return {
      suggestedRecordingQuality,
      suggestedStreamingQuality,
      canRecord4K,
      canRecord1080p,
      canStream1080p
    };
  }

  /**
   * Get network quality indicator emoji
   */
  static getQualityEmoji(quality: NetworkSpeedResult['quality']): string {
    switch (quality) {
      case 'excellent': return '🟢';
      case 'good': return '🟡';
      case 'fair': return '🟠';
      case 'poor': return '🔴';
    }
  }

  /**
   * Get network quality description
   */
  static getQualityDescription(quality: NetworkSpeedResult['quality']): string {
    switch (quality) {
      case 'excellent': return 'Excellent - 4K recording recommended';
      case 'good': return 'Good - 1080p recording recommended';
      case 'fair': return 'Fair - 720p recording recommended';
      case 'poor': return 'Poor - 480p recording recommended';
    }
  }
}

/**
 * Singleton instance for reuse
 */
let detectorInstance: NetworkSpeedDetector | null = null;

/**
 * Get or create network speed detector instance
 */
export function getNetworkSpeedDetector(): NetworkSpeedDetector {
  if (!detectorInstance) {
    detectorInstance = new NetworkSpeedDetector();
  }
  return detectorInstance;
}

/**
 * Quick network speed detection
 */
export async function detectNetworkSpeed(): Promise<NetworkSpeedResult> {
  const detector = getNetworkSpeedDetector();
  return await detector.detect();
}
