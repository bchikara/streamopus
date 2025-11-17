/**
 * HealthMonitor - Collects WebRTC stats and monitors connection health
 * Provides real-time connection quality metrics similar to Discord
 */

import { EventEmitter } from 'events';
import {
  ConnectionMetrics,
  ConnectionQuality,
  ConnectionConfig,
} from './types';

interface PeerConnectionStats {
  id: string;
  type: 'publisher' | 'subscriber';
  metrics: ConnectionMetrics;
  lastCollected: Date;
}

export class HealthMonitor extends EventEmitter {
  private interval: NodeJS.Timeout | null = null;
  private peerConnections: Map<string, RTCPeerConnection> = new Map();
  private peerTypes: Map<string, 'publisher' | 'subscriber'> = new Map();
  private previousStats: Map<string, any> = new Map();
  private isRunning = false;

  constructor(private config: ConnectionConfig) {
    super();
  }

  /**
   * Start health monitoring
   */
  start(): void {
    if (this.isRunning) {
      console.warn('[HealthMonitor] Already started');
      return;
    }

    console.log('[HealthMonitor] Starting health checks every', this.config.healthCheckInterval || 5000, 'ms');

    this.isRunning = true;
    this.interval = setInterval(() => {
      this.collectStats();
    }, this.config.healthCheckInterval || 5000);

    // Collect stats immediately
    this.collectStats();
  }

  /**
   * Stop health monitoring
   */
  stop(): void {
    if (!this.isRunning) {
      return;
    }

    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }

    this.isRunning = false;
    console.log('[HealthMonitor] Stopped');
  }

  /**
   * Check if monitoring is running
   */
  isMonitoring(): boolean {
    return this.isRunning;
  }

  /**
   * Register a peer connection for monitoring
   */
  registerPeerConnection(
    id: string,
    pc: RTCPeerConnection,
    type: 'publisher' | 'subscriber' = 'subscriber'
  ): void {
    console.log(`[HealthMonitor] Registered ${type} peer connection:`, id);

    this.peerConnections.set(id, pc);
    this.peerTypes.set(id, type);

    // Monitor ICE connection state
    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      console.log(`[HealthMonitor] ICE state for ${id}:`, state);

      switch (state) {
        case 'connected':
          this.emit('peer-connected', { id, type });
          break;
        case 'disconnected':
          this.emit('peer-disconnected', { id, type });
          break;
        case 'failed':
          this.emit('peer-failed', { id, type });
          break;
        case 'closed':
          this.emit('peer-closed', { id, type });
          break;
      }
    };

    // Monitor connection state
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      console.log(`[HealthMonitor] Connection state for ${id}:`, state);

      if (state === 'failed') {
        this.emit('connection-failed', { id, type });
      } else if (state === 'disconnected') {
        this.emit('connection-disconnected', { id, type });
      } else if (state === 'connected') {
        this.emit('connection-connected', { id, type });
      }
    };

    // Monitor signaling state
    pc.onsignalingstatechange = () => {
      console.log(`[HealthMonitor] Signaling state for ${id}:`, pc.signalingState);
    };
  }

  /**
   * Unregister a peer connection
   */
  unregisterPeerConnection(id: string): void {
    console.log(`[HealthMonitor] Unregistered peer connection:`, id);
    this.peerConnections.delete(id);
    this.peerTypes.delete(id);
    this.previousStats.delete(id);
  }

  /**
   * Get registered peer connections
   */
  getRegisteredPeers(): Array<{ id: string; type: 'publisher' | 'subscriber' }> {
    return Array.from(this.peerConnections.keys()).map(id => ({
      id,
      type: this.peerTypes.get(id) || 'subscriber',
    }));
  }

  /**
   * Collect stats from all peer connections
   */
  private async collectStats(): Promise<void> {
    if (this.peerConnections.size === 0) {
      // No connections to monitor
      return;
    }

    const allStats: PeerConnectionStats[] = [];

    for (const [id, pc] of this.peerConnections) {
      try {
        const stats = await pc.getStats();
        const metrics = this.parseStats(id, stats);

        if (metrics) {
          allStats.push({
            id,
            type: this.peerTypes.get(id) || 'subscriber',
            metrics,
            lastCollected: new Date(),
          });
        }
      } catch (error) {
        console.error(`[HealthMonitor] Failed to collect stats for ${id}:`, error);
      }
    }

    if (allStats.length > 0) {
      // Aggregate all connection metrics
      const aggregated = this.aggregateMetrics(allStats.map(s => s.metrics));

      // Emit metrics
      this.emit('metrics', aggregated);

      // Emit individual peer stats
      allStats.forEach(stat => {
        this.emit('peer-metrics', {
          id: stat.id,
          type: stat.type,
          metrics: stat.metrics,
        });
      });

      // Check quality thresholds
      if (aggregated.quality === ConnectionQuality.POOR) {
        this.emit('quality-degraded', aggregated);
      } else if (aggregated.quality === ConnectionQuality.OFFLINE) {
        this.emit('disconnected');
      }

      // Log in debug mode
      if (this.config.debug) {
        console.log('[HealthMonitor] Metrics:', {
          quality: aggregated.quality,
          rtt: `${aggregated.rtt}ms`,
          packetLoss: `${aggregated.packetLoss.toFixed(1)}%`,
          bitrate: `${aggregated.bitrate}kbps`,
          connections: allStats.length,
        });
      }
    }
  }

  /**
   * Parse WebRTC stats into our metrics format
   */
  private parseStats(id: string, stats: RTCStatsReport): ConnectionMetrics | null {
    let packetLoss = 0;
    let rtt = 0;
    let jitter = 0;
    let videoBitrate = 0;
    let audioBitrate = 0;
    let videoFps = 0;
    let hasData = false;

    stats.forEach((stat) => {
      // Inbound RTP (receiving from remote)
      if (stat.type === 'inbound-rtp') {
        hasData = true;

        const received = stat.packetsReceived || 0;
        const lost = stat.packetsLost || 0;

        if (received + lost > 0) {
          packetLoss = (lost / (received + lost)) * 100;
        }

        jitter = (stat.jitter || 0) * 1000; // Convert to ms

        // Calculate bitrate from bytes received
        const previous = this.previousStats.get(`${id}-inbound-${stat.ssrc}`);
        if (previous) {
          const bytesDiff = (stat.bytesReceived || 0) - (previous.bytesReceived || 0);
          const timeDiff = (stat.timestamp - previous.timestamp) / 1000; // seconds

          if (timeDiff > 0) {
            const bitrate = (bytesDiff * 8) / timeDiff / 1000; // kbps

            if (stat.kind === 'video') {
              videoBitrate += bitrate;
              videoFps = stat.framesPerSecond || stat.frameRate || 0;
            } else if (stat.kind === 'audio') {
              audioBitrate += bitrate;
            }
          }
        }

        // Store for next comparison
        this.previousStats.set(`${id}-inbound-${stat.ssrc}`, {
          bytesReceived: stat.bytesReceived || 0,
          timestamp: stat.timestamp,
        });
      }

      // Outbound RTP (sending to remote)
      if (stat.type === 'outbound-rtp') {
        hasData = true;

        const previous = this.previousStats.get(`${id}-outbound-${stat.ssrc}`);
        if (previous) {
          const bytesDiff = (stat.bytesSent || 0) - (previous.bytesSent || 0);
          const timeDiff = (stat.timestamp - previous.timestamp) / 1000;

          if (timeDiff > 0) {
            const bitrate = (bytesDiff * 8) / timeDiff / 1000; // kbps

            if (stat.kind === 'video') {
              videoBitrate += bitrate;
            } else if (stat.kind === 'audio') {
              audioBitrate += bitrate;
            }
          }
        }

        this.previousStats.set(`${id}-outbound-${stat.ssrc}`, {
          bytesSent: stat.bytesSent || 0,
          timestamp: stat.timestamp,
        });
      }

      // Candidate pair (RTT)
      if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
        hasData = true;
        rtt = (stat.currentRoundTripTime || 0) * 1000; // Convert to ms
      }

      // Remote inbound RTP (for RTT from remote perspective)
      if (stat.type === 'remote-inbound-rtp') {
        if (stat.roundTripTime) {
          rtt = stat.roundTripTime * 1000; // Convert to ms
        }
      }
    });

    if (!hasData) {
      return null; // No useful stats collected
    }

    const quality = this.calculateQuality(packetLoss, rtt, jitter);

    return {
      packetLoss: Math.round(packetLoss * 10) / 10,
      rtt: Math.round(rtt),
      jitter: Math.round(jitter * 10) / 10,
      bitrate: Math.round(videoBitrate + audioBitrate),
      videoBitrate: Math.round(videoBitrate),
      audioBitrate: Math.round(audioBitrate),
      audioLevel: 0, // TODO: Add audio level detection
      videoFps: Math.round(videoFps),
      quality,
      lastUpdated: new Date(),
    };
  }

  /**
   * Calculate connection quality based on metrics
   */
  private calculateQuality(
    packetLoss: number,
    rtt: number,
    jitter: number
  ): ConnectionQuality {
    const lossThreshold = this.config.packetLossThreshold || 10;
    const rttThreshold = this.config.rttThreshold || 200;
    const jitterThreshold = this.config.jitterThreshold || 50;

    // Poor: High packet loss OR high latency OR high jitter
    if (
      packetLoss > lossThreshold ||
      rtt > rttThreshold ||
      jitter > jitterThreshold
    ) {
      return ConnectionQuality.POOR;
    }

    // Fair: Moderate issues
    if (packetLoss > 5 || rtt > 100 || jitter > 30) {
      return ConnectionQuality.FAIR;
    }

    // Good: Low issues
    if (packetLoss > 1 || rtt > 50 || jitter > 10) {
      return ConnectionQuality.GOOD;
    }

    // Excellent: Minimal issues
    return ConnectionQuality.EXCELLENT;
  }

  /**
   * Aggregate metrics from multiple connections
   */
  private aggregateMetrics(metrics: ConnectionMetrics[]): ConnectionMetrics {
    if (metrics.length === 0) {
      // Return offline quality if no metrics
      return {
        packetLoss: 0,
        rtt: 0,
        jitter: 0,
        bitrate: 0,
        videoBitrate: 0,
        audioBitrate: 0,
        audioLevel: 0,
        videoFps: 0,
        quality: ConnectionQuality.OFFLINE,
        lastUpdated: new Date(),
      };
    }

    if (metrics.length === 1) {
      return metrics[0];
    }

    // Average numeric metrics
    const avg = (arr: number[]) =>
      arr.reduce((a, b) => a + b, 0) / arr.length;

    // Use worst quality
    const qualities = [
      ConnectionQuality.EXCELLENT,
      ConnectionQuality.GOOD,
      ConnectionQuality.FAIR,
      ConnectionQuality.POOR,
      ConnectionQuality.OFFLINE,
    ];

    const worstQuality = metrics.reduce((worst, m) => {
      const currentIndex = qualities.indexOf(m.quality);
      const worstIndex = qualities.indexOf(worst);
      return currentIndex > worstIndex ? m.quality : worst;
    }, ConnectionQuality.EXCELLENT);

    return {
      packetLoss: Math.round(avg(metrics.map((m) => m.packetLoss)) * 10) / 10,
      rtt: Math.round(avg(metrics.map((m) => m.rtt))),
      jitter: Math.round(avg(metrics.map((m) => m.jitter)) * 10) / 10,
      bitrate: Math.round(avg(metrics.map((m) => m.bitrate))),
      videoBitrate: Math.round(avg(metrics.map((m) => m.videoBitrate))),
      audioBitrate: Math.round(avg(metrics.map((m) => m.audioBitrate))),
      audioLevel: Math.round(avg(metrics.map((m) => m.audioLevel))),
      videoFps: Math.round(avg(metrics.map((m) => m.videoFps))),
      quality: worstQuality,
      lastUpdated: new Date(),
    };
  }

  /**
   * Get current metrics without waiting for next collection
   */
  async getCurrentMetrics(): Promise<ConnectionMetrics | null> {
    if (this.peerConnections.size === 0) {
      return null;
    }

    const allMetrics: ConnectionMetrics[] = [];

    for (const [id, pc] of this.peerConnections) {
      try {
        const stats = await pc.getStats();
        const metrics = this.parseStats(id, stats);
        if (metrics) {
          allMetrics.push(metrics);
        }
      } catch (error) {
        console.error(`[HealthMonitor] Failed to get current metrics for ${id}:`, error);
      }
    }

    return allMetrics.length > 0 ? this.aggregateMetrics(allMetrics) : null;
  }

  /**
   * Reset all stats
   */
  reset(): void {
    this.previousStats.clear();
    console.log('[HealthMonitor] Reset all stats');
  }

  /**
   * Cleanup
   */
  destroy(): void {
    this.stop();
    this.peerConnections.clear();
    this.peerTypes.clear();
    this.previousStats.clear();
    this.removeAllListeners();
  }
}
