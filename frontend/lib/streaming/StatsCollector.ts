/**
 * StatsCollector.ts
 *
 * Collects real-time WebRTC statistics for adaptive quality management
 *
 * Key Metrics:
 * - RTT (Round-Trip Time) - Network latency
 * - Packet Loss - % of packets lost
 * - Jitter - Variation in packet arrival time
 * - Bitrate - Current sending bitrate
 * - FPS - Video framerate
 * - Resolution - Video dimensions
 *
 * Based on Discord/Zoom patterns for network quality monitoring
 */

export interface ConnectionStats {
  // Network metrics
  rtt: number;              // Round-trip time in ms
  packetLoss: number;       // Packet loss percentage (0-100)
  jitter: number;           // Jitter in ms

  // Video metrics
  videoBitrate: number;     // Current video bitrate in bps
  videoFramerate: number;   // Current FPS
  videoWidth: number;       // Current resolution width
  videoHeight: number;      // Current resolution height

  // Audio metrics
  audioBitrate: number;     // Current audio bitrate in bps
  audioLevel: number;       // Audio level (0-1)

  // Connection quality
  quality: 'excellent' | 'good' | 'fair' | 'poor' | 'critical';
  qualityScore: number;     // 0-100 score

  // Timestamps
  timestamp: number;
  collectedAt: Date;
}

export interface StatsHistory {
  stats: ConnectionStats[];
  maxSize: number;
  avgRtt: number;
  avgPacketLoss: number;
  avgJitter: number;
  trend: 'improving' | 'stable' | 'degrading';
}

interface StatsCollectorConfig {
  interval: number;                    // How often to collect (ms)
  historySize: number;                 // How many samples to keep
  onStatsUpdate?: (stats: ConnectionStats) => void;
  onQualityChange?: (oldQuality: string, newQuality: string) => void;
}

/**
 * StatsCollector
 *
 * Monitors WebRTC connection statistics in real-time
 */
export class StatsCollector {
  private peerConnection: RTCPeerConnection | null = null;
  private config: StatsCollectorConfig;
  private collectionInterval: NodeJS.Timeout | null = null;
  private history: ConnectionStats[] = [];
  private lastStats: ConnectionStats | null = null;
  private lastQuality: string = 'excellent';

  // Previous values for calculating deltas
  private prevBytesSent = 0;
  private prevBytesReceived = 0;
  private prevPacketsSent = 0;
  private prevPacketsReceived = 0;
  private prevPacketsLost = 0;
  private prevTimestamp = 0;

  constructor(config?: Partial<StatsCollectorConfig>) {
    this.config = {
      interval: config?.interval ?? 1000,           // Collect every 1 second
      historySize: config?.historySize ?? 30,       // Keep last 30 samples (30 seconds)
      onStatsUpdate: config?.onStatsUpdate,
      onQualityChange: config?.onQualityChange
    };

    console.log('[StatsCollector] Initialized:', this.config);
  }

  /**
   * Start collecting stats from a peer connection
   */
  start(peerConnection: RTCPeerConnection): void {
    if (this.collectionInterval) {
      console.warn('[StatsCollector] Already collecting, stopping previous collection');
      this.stop();
    }

    this.peerConnection = peerConnection;
    this.history = [];
    this.lastStats = null;

    console.log('[StatsCollector] Starting stats collection');

    // Collect immediately
    this.collectStats();

    // Then collect on interval
    this.collectionInterval = setInterval(() => {
      this.collectStats();
    }, this.config.interval);
  }

  /**
   * Stop collecting stats
   */
  stop(): void {
    if (this.collectionInterval) {
      clearInterval(this.collectionInterval);
      this.collectionInterval = null;
    }

    this.peerConnection = null;
    console.log('[StatsCollector] Stopped stats collection');
  }

  /**
   * Get latest stats
   */
  getLatestStats(): ConnectionStats | null {
    return this.lastStats;
  }

  /**
   * Get stats history
   */
  getHistory(): StatsHistory {
    const avgRtt = this.calculateAverage(this.history.map(s => s.rtt));
    const avgPacketLoss = this.calculateAverage(this.history.map(s => s.packetLoss));
    const avgJitter = this.calculateAverage(this.history.map(s => s.jitter));

    return {
      stats: [...this.history],
      maxSize: this.config.historySize,
      avgRtt,
      avgPacketLoss,
      avgJitter,
      trend: this.calculateTrend()
    };
  }

  /**
   * Collect stats from peer connection
   */
  private async collectStats(): Promise<void> {
    if (!this.peerConnection) return;

    try {
      const stats = await this.peerConnection.getStats();
      const connectionStats = this.parseStats(stats);

      if (connectionStats) {
        this.lastStats = connectionStats;
        this.addToHistory(connectionStats);

        // Callback
        if (this.config.onStatsUpdate) {
          this.config.onStatsUpdate(connectionStats);
        }

        // Check for quality change
        if (connectionStats.quality !== this.lastQuality) {
          if (this.config.onQualityChange) {
            this.config.onQualityChange(this.lastQuality, connectionStats.quality);
          }
          this.lastQuality = connectionStats.quality;
        }
      }
    } catch (error) {
      console.error('[StatsCollector] Error collecting stats:', error);
    }
  }

  /**
   * Parse RTCStatsReport into our format
   */
  private parseStats(statsReport: RTCStatsReport): ConnectionStats | null {
    let rtt = 0;
    let packetLoss = 0;
    let jitter = 0;
    let videoBitrate = 0;
    let videoFramerate = 0;
    let videoWidth = 0;
    let videoHeight = 0;
    let audioBitrate = 0;
    let audioLevel = 0;

    const now = Date.now();
    const timeDelta = this.prevTimestamp > 0 ? (now - this.prevTimestamp) / 1000 : 1;

    statsReport.forEach((report) => {
      // Outbound RTP (sending)
      if (report.type === 'outbound-rtp') {
        if (report.kind === 'video') {
          // Video bitrate
          if (report.bytesSent !== undefined && this.prevBytesSent > 0) {
            const bytesSent = report.bytesSent - this.prevBytesSent;
            videoBitrate = (bytesSent * 8) / timeDelta; // bits per second
          }
          this.prevBytesSent = report.bytesSent || 0;

          // Video FPS
          if (report.framesPerSecond !== undefined) {
            videoFramerate = report.framesPerSecond;
          } else if (report.framesSent !== undefined) {
            // Calculate FPS from frames sent
            videoFramerate = report.framesSent / timeDelta;
          }

          // Video resolution
          if (report.frameWidth !== undefined && report.frameHeight !== undefined) {
            videoWidth = report.frameWidth;
            videoHeight = report.frameHeight;
          }
        }

        if (report.kind === 'audio') {
          // Audio bitrate
          if (report.bytesSent !== undefined && this.prevBytesSent > 0) {
            const bytesSent = report.bytesSent - this.prevBytesSent;
            audioBitrate = (bytesSent * 8) / timeDelta;
          }
        }
      }

      // Inbound RTP (receiving)
      if (report.type === 'inbound-rtp') {
        // Jitter
        if (report.jitter !== undefined) {
          jitter = report.jitter * 1000; // Convert to ms
        }

        // Packet loss calculation
        if (report.packetsLost !== undefined && report.packetsReceived !== undefined) {
          const totalPackets = report.packetsReceived + report.packetsLost;
          if (totalPackets > 0) {
            packetLoss = (report.packetsLost / totalPackets) * 100;
          }
        }
      }

      // Remote inbound RTP (for RTT)
      if (report.type === 'remote-inbound-rtp') {
        if (report.roundTripTime !== undefined) {
          rtt = report.roundTripTime * 1000; // Convert to ms
        }
      }

      // Candidate pair (for RTT if not available from remote-inbound-rtp)
      if (report.type === 'candidate-pair' && report.state === 'succeeded') {
        if (report.currentRoundTripTime !== undefined) {
          rtt = report.currentRoundTripTime * 1000; // Convert to ms
        }
      }

      // Track (for audio level)
      if (report.type === 'track' && report.kind === 'audio') {
        if (report.audioLevel !== undefined) {
          audioLevel = report.audioLevel;
        }
      }
    });

    this.prevTimestamp = now;

    // Calculate quality
    const quality = this.calculateQuality(rtt, packetLoss, jitter);
    const qualityScore = this.calculateQualityScore(rtt, packetLoss, jitter);

    return {
      rtt,
      packetLoss,
      jitter,
      videoBitrate,
      videoFramerate,
      videoWidth,
      videoHeight,
      audioBitrate,
      audioLevel,
      quality,
      qualityScore,
      timestamp: now,
      collectedAt: new Date()
    };
  }

  /**
   * Calculate connection quality based on metrics
   *
   * Discord's quality levels:
   * - Excellent: RTT < 100ms, Packet loss < 2%
   * - Good: RTT < 200ms, Packet loss < 5%
   * - Fair: RTT < 300ms, Packet loss < 10%
   * - Poor: RTT < 400ms, Packet loss < 20%
   * - Critical: RTT >= 400ms or Packet loss >= 20%
   */
  private calculateQuality(
    rtt: number,
    packetLoss: number,
    jitter: number
  ): 'excellent' | 'good' | 'fair' | 'poor' | 'critical' {
    // Critical conditions (any triggers critical)
    if (rtt >= 400 || packetLoss >= 20 || jitter >= 100) {
      return 'critical';
    }

    // Poor conditions
    if (rtt >= 300 || packetLoss >= 10 || jitter >= 50) {
      return 'poor';
    }

    // Fair conditions
    if (rtt >= 200 || packetLoss >= 5 || jitter >= 30) {
      return 'fair';
    }

    // Good conditions
    if (rtt >= 100 || packetLoss >= 2 || jitter >= 20) {
      return 'good';
    }

    // Excellent
    return 'excellent';
  }

  /**
   * Calculate quality score (0-100)
   */
  private calculateQualityScore(
    rtt: number,
    packetLoss: number,
    jitter: number
  ): number {
    // Score based on RTT (50% weight)
    let rttScore = 100;
    if (rtt > 400) rttScore = 0;
    else if (rtt > 300) rttScore = 25;
    else if (rtt > 200) rttScore = 50;
    else if (rtt > 100) rttScore = 75;

    // Score based on packet loss (30% weight)
    let lossScore = 100;
    if (packetLoss >= 20) lossScore = 0;
    else if (packetLoss >= 10) lossScore = 25;
    else if (packetLoss >= 5) lossScore = 50;
    else if (packetLoss >= 2) lossScore = 75;

    // Score based on jitter (20% weight)
    let jitterScore = 100;
    if (jitter >= 100) jitterScore = 0;
    else if (jitter >= 50) jitterScore = 25;
    else if (jitter >= 30) jitterScore = 50;
    else if (jitter >= 20) jitterScore = 75;

    // Weighted average
    const totalScore = (rttScore * 0.5) + (lossScore * 0.3) + (jitterScore * 0.2);
    return Math.round(totalScore);
  }

  /**
   * Add stats to history
   */
  private addToHistory(stats: ConnectionStats): void {
    this.history.push(stats);

    // Keep only last N samples
    if (this.history.length > this.config.historySize) {
      this.history.shift();
    }
  }

  /**
   * Calculate average of array
   */
  private calculateAverage(values: number[]): number {
    if (values.length === 0) return 0;
    const sum = values.reduce((acc, val) => acc + val, 0);
    return sum / values.length;
  }

  /**
   * Calculate trend (improving/stable/degrading)
   */
  private calculateTrend(): 'improving' | 'stable' | 'degrading' {
    if (this.history.length < 5) return 'stable';

    // Compare last 5 samples with previous 5 samples
    const recentScores = this.history.slice(-5).map(s => s.qualityScore);
    const olderScores = this.history.slice(-10, -5).map(s => s.qualityScore);

    if (olderScores.length === 0) return 'stable';

    const recentAvg = this.calculateAverage(recentScores);
    const olderAvg = this.calculateAverage(olderScores);

    const diff = recentAvg - olderAvg;

    if (diff > 10) return 'improving';
    if (diff < -10) return 'degrading';
    return 'stable';
  }

  /**
   * Get connection quality indicator (for UI)
   */
  getQualityIndicator(): {
    quality: string;
    color: string;
    bars: number; // 0-5 bars like WiFi indicator
    message: string;
  } {
    const stats = this.lastStats;
    if (!stats) {
      return {
        quality: 'unknown',
        color: 'gray',
        bars: 0,
        message: 'Connecting...'
      };
    }

    switch (stats.quality) {
      case 'excellent':
        return {
          quality: 'excellent',
          color: 'green',
          bars: 5,
          message: 'Excellent connection'
        };
      case 'good':
        return {
          quality: 'good',
          color: 'green',
          bars: 4,
          message: 'Good connection'
        };
      case 'fair':
        return {
          quality: 'fair',
          color: 'yellow',
          bars: 3,
          message: 'Fair connection'
        };
      case 'poor':
        return {
          quality: 'poor',
          color: 'orange',
          bars: 2,
          message: 'Poor connection - quality reduced'
        };
      case 'critical':
        return {
          quality: 'critical',
          color: 'red',
          bars: 1,
          message: 'Critical connection - audio only'
        };
    }
  }

  /**
   * Check if connection is stable (for adaptive quality decisions)
   */
  isConnectionStable(): boolean {
    const history = this.getHistory();
    return history.trend !== 'degrading';
  }

  /**
   * Get recommendation for quality adjustment
   */
  getQualityRecommendation(): {
    shouldAdjust: boolean;
    targetQuality: 'HD' | 'SD' | 'LD' | 'audio-only';
    reason: string;
  } {
    const stats = this.lastStats;
    if (!stats) {
      return {
        shouldAdjust: false,
        targetQuality: 'HD',
        reason: 'No stats available'
      };
    }

    // Critical - audio only
    if (stats.quality === 'critical') {
      return {
        shouldAdjust: true,
        targetQuality: 'audio-only',
        reason: `RTT: ${Math.round(stats.rtt)}ms, Loss: ${stats.packetLoss.toFixed(1)}%`
      };
    }

    // Poor - low definition
    if (stats.quality === 'poor') {
      return {
        shouldAdjust: true,
        targetQuality: 'LD',
        reason: `RTT: ${Math.round(stats.rtt)}ms, Loss: ${stats.packetLoss.toFixed(1)}%`
      };
    }

    // Fair - standard definition
    if (stats.quality === 'fair') {
      return {
        shouldAdjust: true,
        targetQuality: 'SD',
        reason: `RTT: ${Math.round(stats.rtt)}ms, Loss: ${stats.packetLoss.toFixed(1)}%`
      };
    }

    // Good/Excellent - HD
    return {
      shouldAdjust: false,
      targetQuality: 'HD',
      reason: 'Connection is good'
    };
  }

  /**
   * Debug: Print current stats
   */
  printStats(): void {
    const stats = this.lastStats;
    if (!stats) {
      console.log('[StatsCollector] No stats available');
      return;
    }

    console.log('=== Connection Stats ===');
    console.log(`Quality: ${stats.quality} (${stats.qualityScore}/100)`);
    console.log(`RTT: ${Math.round(stats.rtt)}ms`);
    console.log(`Packet Loss: ${stats.packetLoss.toFixed(2)}%`);
    console.log(`Jitter: ${Math.round(stats.jitter)}ms`);
    console.log(`Video: ${Math.round(stats.videoBitrate / 1000)}kbps @ ${Math.round(stats.videoFramerate)}fps (${stats.videoWidth}x${stats.videoHeight})`);
    console.log(`Audio: ${Math.round(stats.audioBitrate / 1000)}kbps`);
    console.log('========================');
  }
}
