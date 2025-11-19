/**
 * AdaptiveQualityManager.ts
 *
 * Manages adaptive quality adjustments based on network conditions
 * Implements Discord/Zoom pattern for graceful degradation
 *
 * Quality Tiers:
 * - HD: 1280x720 @ 30fps, 2.5Mbps (excellent/good network)
 * - SD: 640x480 @ 30fps, 1Mbps (fair network)
 * - LD: 320x240 @ 15fps, 500Kbps (poor network)
 * - Audio-only: No video (critical network)
 *
 * Key Features:
 * - Automatic quality adjustment based on network stats
 * - Hysteresis to prevent flapping
 * - Smooth transitions (no abrupt changes)
 * - User override capability
 */

import { ConnectionStats } from './StatsCollector';

export type QualityTier = 'HD' | 'SD' | 'LD' | 'audio-only';

export interface QualityProfile {
  tier: QualityTier;
  width: number;
  height: number;
  framerate: number;
  videoBitrate: number;
  audioBitrate: number;
  label: string;
}

export interface QualityAdjustment {
  from: QualityTier;
  to: QualityTier;
  reason: string;
  timestamp: number;
  stats: {
    rtt: number;
    packetLoss: number;
    qualityScore: number;
  };
}

interface AdaptiveQualityConfig {
  enabled: boolean;
  minQuality: QualityTier;                    // Don't go below this
  maxQuality: QualityTier;                    // Don't go above this
  adjustmentInterval: number;                  // Minimum time between adjustments (ms)
  stabilityThreshold: number;                  // How many samples before adjusting
  hysteresisMargin: number;                    // Prevent flapping (quality score margin)
  onQualityChange?: (adjustment: QualityAdjustment) => void;
}

/**
 * Quality profiles (Discord-like)
 */
const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  'HD': {
    tier: 'HD',
    width: 1280,
    height: 720,
    framerate: 30,
    videoBitrate: 2500000,    // 2.5 Mbps
    audioBitrate: 128000,     // 128 kbps
    label: 'High Definition'
  },
  'SD': {
    tier: 'SD',
    width: 640,
    height: 480,
    framerate: 30,
    videoBitrate: 1000000,    // 1 Mbps
    audioBitrate: 64000,      // 64 kbps
    label: 'Standard Definition'
  },
  'LD': {
    tier: 'LD',
    width: 320,
    height: 240,
    framerate: 15,
    videoBitrate: 500000,     // 500 Kbps
    audioBitrate: 64000,      // 64 kbps
    label: 'Low Definition'
  },
  'audio-only': {
    tier: 'audio-only',
    width: 0,
    height: 0,
    framerate: 0,
    videoBitrate: 0,
    audioBitrate: 64000,      // 64 kbps
    label: 'Audio Only'
  }
};

/**
 * AdaptiveQualityManager
 *
 * Automatically adjusts video quality based on network conditions
 */
export class AdaptiveQualityManager {
  private config: AdaptiveQualityConfig;
  private currentTier: QualityTier = 'HD';
  private targetTier: QualityTier = 'HD';
  private isAdjusting = false;
  private lastAdjustment = 0;
  private adjustmentHistory: QualityAdjustment[] = [];

  // Stability tracking (prevent rapid changes)
  private recentStats: ConnectionStats[] = [];
  private consecutivePoorSamples = 0;
  private consecutiveGoodSamples = 0;

  constructor(config?: Partial<AdaptiveQualityConfig>) {
    this.config = {
      enabled: config?.enabled ?? true,
      minQuality: config?.minQuality ?? 'audio-only',
      maxQuality: config?.maxQuality ?? 'HD',
      adjustmentInterval: config?.adjustmentInterval ?? 5000,  // Adjust at most every 5 seconds
      stabilityThreshold: config?.stabilityThreshold ?? 3,     // Need 3 consecutive samples
      hysteresisMargin: config?.hysteresisMargin ?? 15,        // 15 point margin
      onQualityChange: config?.onQualityChange
    };

    console.log('[AdaptiveQuality] Initialized:', this.config);
  }

  /**
   * Process new stats and determine if quality adjustment needed
   */
  processStats(stats: ConnectionStats): QualityTier | null {
    if (!this.config.enabled) return null;

    // Add to recent stats
    this.recentStats.push(stats);
    if (this.recentStats.length > 10) {
      this.recentStats.shift();
    }

    // Determine target quality based on stats
    const recommendedTier = this.determineQualityTier(stats);

    // Check if we should adjust
    if (this.shouldAdjust(recommendedTier, stats)) {
      return this.adjustQuality(recommendedTier, stats);
    }

    return null;
  }

  /**
   * Determine appropriate quality tier based on connection stats
   */
  private determineQualityTier(stats: ConnectionStats): QualityTier {
    const { rtt, packetLoss, qualityScore } = stats;

    // Critical network - audio only
    if (rtt > 400 || packetLoss > 20 || qualityScore < 20) {
      return 'audio-only';
    }

    // Poor network - low definition
    if (rtt > 300 || packetLoss > 10 || qualityScore < 40) {
      return 'LD';
    }

    // Fair network - standard definition
    if (rtt > 200 || packetLoss > 5 || qualityScore < 60) {
      return 'SD';
    }

    // Good/Excellent network - high definition
    return 'HD';
  }

  /**
   * Check if we should adjust quality
   * Implements hysteresis to prevent flapping
   */
  private shouldAdjust(targetTier: QualityTier, stats: ConnectionStats): boolean {
    // Don't adjust if disabled
    if (!this.config.enabled) return false;

    // Don't adjust if currently adjusting
    if (this.isAdjusting) return false;

    // Don't adjust too frequently
    const timeSinceLastAdjustment = Date.now() - this.lastAdjustment;
    if (timeSinceLastAdjustment < this.config.adjustmentInterval) {
      return false;
    }

    // Same tier - no adjustment needed
    if (targetTier === this.currentTier) {
      this.consecutivePoorSamples = 0;
      this.consecutiveGoodSamples = 0;
      return false;
    }

    // Downgrade (worse quality)
    if (this.isDowngrade(targetTier)) {
      this.consecutivePoorSamples++;
      this.consecutiveGoodSamples = 0;

      // Need multiple consecutive poor samples before downgrading
      if (this.consecutivePoorSamples >= this.config.stabilityThreshold) {
        console.log(`[AdaptiveQuality] Downgrade threshold met: ${this.currentTier} → ${targetTier}`);
        return true;
      }

      console.log(`[AdaptiveQuality] Poor sample ${this.consecutivePoorSamples}/${this.config.stabilityThreshold}`);
      return false;
    }

    // Upgrade (better quality)
    if (this.isUpgrade(targetTier)) {
      this.consecutiveGoodSamples++;
      this.consecutivePoorSamples = 0;

      // Apply hysteresis - need higher quality score to upgrade
      const upgradeThreshold = this.getUpgradeThreshold(this.currentTier);
      if (stats.qualityScore < upgradeThreshold) {
        console.log(`[AdaptiveQuality] Quality score ${stats.qualityScore} below upgrade threshold ${upgradeThreshold}`);
        return false;
      }

      // Need more consecutive good samples to upgrade (prevent premature upgrades)
      const requiredGoodSamples = this.config.stabilityThreshold * 2; // 2x threshold for upgrades
      if (this.consecutiveGoodSamples >= requiredGoodSamples) {
        console.log(`[AdaptiveQuality] Upgrade threshold met: ${this.currentTier} → ${targetTier}`);
        return true;
      }

      console.log(`[AdaptiveQuality] Good sample ${this.consecutiveGoodSamples}/${requiredGoodSamples}`);
      return false;
    }

    return false;
  }

  /**
   * Check if target is a downgrade from current
   */
  private isDowngrade(targetTier: QualityTier): boolean {
    const tiers: QualityTier[] = ['HD', 'SD', 'LD', 'audio-only'];
    const currentIndex = tiers.indexOf(this.currentTier);
    const targetIndex = tiers.indexOf(targetTier);
    return targetIndex > currentIndex; // Higher index = worse quality
  }

  /**
   * Check if target is an upgrade from current
   */
  private isUpgrade(targetTier: QualityTier): boolean {
    const tiers: QualityTier[] = ['HD', 'SD', 'LD', 'audio-only'];
    const currentIndex = tiers.indexOf(this.currentTier);
    const targetIndex = tiers.indexOf(targetTier);
    return targetIndex < currentIndex; // Lower index = better quality
  }

  /**
   * Get upgrade threshold (apply hysteresis)
   */
  private getUpgradeThreshold(currentTier: QualityTier): number {
    // Need higher quality score to upgrade than to stay at current level
    const baseThresholds: Record<QualityTier, number> = {
      'audio-only': 40, // Need 40+ to upgrade to LD
      'LD': 60,         // Need 60+ to upgrade to SD
      'SD': 75,         // Need 75+ to upgrade to HD
      'HD': 100         // Already at max
    };

    return baseThresholds[currentTier] + this.config.hysteresisMargin;
  }

  /**
   * Adjust quality to target tier
   */
  private adjustQuality(targetTier: QualityTier, stats: ConnectionStats): QualityTier {
    const fromTier = this.currentTier;

    // Enforce min/max quality constraints
    const constrainedTier = this.applyConstraints(targetTier);

    if (constrainedTier === fromTier) {
      console.log(`[AdaptiveQuality] Quality adjustment blocked by constraints`);
      return fromTier;
    }

    console.log(`[AdaptiveQuality] 🔄 Adjusting quality: ${fromTier} → ${constrainedTier}`);
    console.log(`[AdaptiveQuality] Stats: RTT=${Math.round(stats.rtt)}ms, Loss=${stats.packetLoss.toFixed(1)}%, Score=${stats.qualityScore}`);

    this.currentTier = constrainedTier;
    this.targetTier = constrainedTier;
    this.lastAdjustment = Date.now();
    this.consecutivePoorSamples = 0;
    this.consecutiveGoodSamples = 0;

    // Record adjustment
    const adjustment: QualityAdjustment = {
      from: fromTier,
      to: constrainedTier,
      reason: this.getAdjustmentReason(stats),
      timestamp: Date.now(),
      stats: {
        rtt: stats.rtt,
        packetLoss: stats.packetLoss,
        qualityScore: stats.qualityScore
      }
    };

    this.adjustmentHistory.push(adjustment);
    if (this.adjustmentHistory.length > 20) {
      this.adjustmentHistory.shift();
    }

    // Callback
    if (this.config.onQualityChange) {
      this.config.onQualityChange(adjustment);
    }

    return constrainedTier;
  }

  /**
   * Apply min/max quality constraints
   */
  private applyConstraints(tier: QualityTier): QualityTier {
    const tiers: QualityTier[] = ['HD', 'SD', 'LD', 'audio-only'];
    const tierIndex = tiers.indexOf(tier);
    const minIndex = tiers.indexOf(this.config.minQuality);
    const maxIndex = tiers.indexOf(this.config.maxQuality);

    if (tierIndex < maxIndex) return this.config.maxQuality; // Too high
    if (tierIndex > minIndex) return this.config.minQuality; // Too low
    return tier;
  }

  /**
   * Get human-readable adjustment reason
   */
  private getAdjustmentReason(stats: ConnectionStats): string {
    const reasons: string[] = [];

    if (stats.rtt > 400) reasons.push('High latency');
    else if (stats.rtt > 300) reasons.push('Elevated latency');
    else if (stats.rtt > 200) reasons.push('Moderate latency');

    if (stats.packetLoss > 20) reasons.push('Severe packet loss');
    else if (stats.packetLoss > 10) reasons.push('High packet loss');
    else if (stats.packetLoss > 5) reasons.push('Packet loss detected');

    if (stats.jitter > 100) reasons.push('High jitter');

    if (reasons.length === 0) {
      return 'Network quality improved';
    }

    return reasons.join(', ');
  }

  /**
   * Get current quality profile
   */
  getCurrentProfile(): QualityProfile {
    return QUALITY_PROFILES[this.currentTier];
  }

  /**
   * Get target quality profile
   */
  getTargetProfile(): QualityProfile {
    return QUALITY_PROFILES[this.targetTier];
  }

  /**
   * Get quality profile by tier
   */
  getProfile(tier: QualityTier): QualityProfile {
    return QUALITY_PROFILES[tier];
  }

  /**
   * Manually set quality (user override)
   */
  setManualQuality(tier: QualityTier): void {
    console.log(`[AdaptiveQuality] Manual quality set: ${tier}`);
    this.currentTier = tier;
    this.targetTier = tier;
    this.consecutivePoorSamples = 0;
    this.consecutiveGoodSamples = 0;
  }

  /**
   * Enable/disable adaptive quality
   */
  setEnabled(enabled: boolean): void {
    console.log(`[AdaptiveQuality] Adaptive quality ${enabled ? 'enabled' : 'disabled'}`);
    this.config.enabled = enabled;
  }

  /**
   * Get adjustment history
   */
  getAdjustmentHistory(): QualityAdjustment[] {
    return [...this.adjustmentHistory];
  }

  /**
   * Reset to default quality
   */
  reset(): void {
    console.log('[AdaptiveQuality] Reset to HD');
    this.currentTier = 'HD';
    this.targetTier = 'HD';
    this.consecutivePoorSamples = 0;
    this.consecutiveGoodSamples = 0;
    this.adjustmentHistory = [];
    this.recentStats = [];
  }

  /**
   * Get current tier
   */
  getCurrentTier(): QualityTier {
    return this.currentTier;
  }

  /**
   * Check if currently adjusting
   */
  isCurrentlyAdjusting(): boolean {
    return this.isAdjusting;
  }

  /**
   * Get statistics about adjustments
   */
  getStats(): {
    currentTier: QualityTier;
    targetTier: QualityTier;
    totalAdjustments: number;
    downgrades: number;
    upgrades: number;
    lastAdjustment: number | null;
    averageQualityScore: number;
  } {
    const downgrades = this.adjustmentHistory.filter(a => this.isDowngrade(a.to)).length;
    const upgrades = this.adjustmentHistory.filter(a => this.isUpgrade(a.to)).length;

    const avgScore = this.recentStats.length > 0
      ? this.recentStats.reduce((sum, s) => sum + s.qualityScore, 0) / this.recentStats.length
      : 0;

    return {
      currentTier: this.currentTier,
      targetTier: this.targetTier,
      totalAdjustments: this.adjustmentHistory.length,
      downgrades,
      upgrades,
      lastAdjustment: this.lastAdjustment > 0 ? this.lastAdjustment : null,
      averageQualityScore: Math.round(avgScore)
    };
  }

  /**
   * Debug: Print current state
   */
  printState(): void {
    const profile = this.getCurrentProfile();
    console.log('=== Adaptive Quality State ===');
    console.log(`Current: ${this.currentTier} (${profile.label})`);
    console.log(`Resolution: ${profile.width}x${profile.height} @ ${profile.framerate}fps`);
    console.log(`Bitrate: ${Math.round(profile.videoBitrate / 1000)}kbps`);
    console.log(`Consecutive poor samples: ${this.consecutivePoorSamples}`);
    console.log(`Consecutive good samples: ${this.consecutiveGoodSamples}`);
    console.log(`Total adjustments: ${this.adjustmentHistory.length}`);
    console.log('==============================');
  }
}

/**
 * Helper: Get all quality profiles
 */
export function getAllQualityProfiles(): QualityProfile[] {
  return Object.values(QUALITY_PROFILES);
}

/**
 * Helper: Get quality tier from string
 */
export function parseQualityTier(tier: string): QualityTier {
  const normalized = tier.toLowerCase();
  if (normalized.includes('hd') || normalized.includes('high')) return 'HD';
  if (normalized.includes('sd') || normalized.includes('standard')) return 'SD';
  if (normalized.includes('ld') || normalized.includes('low')) return 'LD';
  if (normalized.includes('audio')) return 'audio-only';
  return 'HD'; // Default
}
