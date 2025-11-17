/**
 * ICEManager - Optimizes ICE candidate gathering and connection
 * Provides STUN/TURN configuration and connection type detection
 */

import { EventEmitter } from 'events';
import { DEFAULT_ICE_SERVERS } from './types';

export enum ICEConnectionType {
  DIRECT = 'direct',     // Direct P2P (best)
  STUN = 'stun',         // Via STUN server (good)
  TURN_UDP = 'turn-udp', // Via TURN UDP relay (fair)
  TURN_TCP = 'turn-tcp', // Via TURN TCP relay (poor)
  UNKNOWN = 'unknown',
}

interface ICECandidate extends RTCIceCandidate {
  candidateType?: string;
  protocol?: string;
}

export class ICEManager extends EventEmitter {
  private iceServers: RTCIceServer[];
  private candidateGatheringTimeout: number = 3000; // 3s timeout
  private trickling: boolean = true; // Enable ICE trickling

  constructor(customIceServers?: RTCIceServer[]) {
    super();
    this.iceServers = customIceServers || DEFAULT_ICE_SERVERS;
  }

  /**
   * Get RTCConfiguration with optimized ICE settings
   */
  getConfiguration(): RTCConfiguration {
    return {
      iceServers: this.iceServers,
      iceCandidatePoolSize: 10,
      iceTransportPolicy: 'all', // Try all connection types
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    };
  }

  /**
   * Set custom STUN/TURN servers
   */
  setIceServers(servers: RTCIceServer[]): void {
    this.iceServers = servers;
    console.log('[ICEManager] Updated ICE servers:', servers.length, 'configured');
  }

  /**
   * Add TURN server (for fallback)
   */
  addTurnServer(
    urls: string | string[],
    username?: string,
    credential?: string
  ): void {
    const turnServer: RTCIceServer = { urls };

    if (username && credential) {
      turnServer.username = username;
      turnServer.credential = credential;
    }

    this.iceServers.push(turnServer);
    console.log('[ICEManager] Added TURN server:', urls);
  }

  /**
   * Setup ICE candidate handling for a peer connection
   */
  setupICEHandling(
    pc: RTCPeerConnection,
    onCandidate: (candidate: RTCIceCandidate) => void
  ): void {
    let candidatesGathered = 0;

    // Handle ICE candidates
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        candidatesGathered++;

        const candidate = event.candidate as ICECandidate;
        const type = this.getCandidateType(candidate);

        console.log(
          `[ICEManager] ICE candidate gathered (${candidatesGathered}):`,
          type,
          candidate.protocol
        );

        this.emit('candidate', {
          candidate,
          type,
          total: candidatesGathered,
        });

        // Send candidate immediately if trickling enabled
        if (this.trickling) {
          onCandidate(event.candidate);
        }
      } else {
        // null candidate means gathering complete
        console.log(
          `[ICEManager] ICE gathering complete. Total candidates: ${candidatesGathered}`
        );
        this.emit('gathering-complete', { total: candidatesGathered });
      }
    };

    // Monitor ICE gathering state
    pc.onicegatheringstatechange = () => {
      console.log('[ICEManager] ICE gathering state:', pc.iceGatheringState);
      this.emit('gathering-state-change', pc.iceGatheringState);
    };

    // Monitor ICE connection state
    pc.oniceconnectionstatechange = () => {
      console.log('[ICEManager] ICE connection state:', pc.iceConnectionState);

      if (pc.iceConnectionState === 'connected') {
        this.analyzeConnectionType(pc);
      }

      this.emit('connection-state-change', pc.iceConnectionState);
    };

    // Set gathering timeout
    setTimeout(() => {
      if (pc.iceGatheringState !== 'complete') {
        console.warn(
          `[ICEManager] ICE gathering timeout after ${this.candidateGatheringTimeout}ms`
        );
        this.emit('gathering-timeout', { total: candidatesGathered });
      }
    }, this.candidateGatheringTimeout);
  }

  /**
   * Determine candidate type (host, srflx, relay)
   */
  private getCandidateType(candidate: ICECandidate): string {
    // Parse candidate string for type
    if (candidate.candidate) {
      if (candidate.candidate.includes('typ host')) return 'host';
      if (candidate.candidate.includes('typ srflx')) return 'srflx'; // STUN
      if (candidate.candidate.includes('typ relay')) return 'relay'; // TURN
      if (candidate.candidate.includes('typ prflx')) return 'prflx';
    }

    // Fallback to candidateType if available
    if (candidate.candidateType) {
      return candidate.candidateType;
    }

    return 'unknown';
  }

  /**
   * Analyze connection type after ICE connects
   */
  private async analyzeConnectionType(pc: RTCPeerConnection): Promise<void> {
    try {
      const stats = await pc.getStats();
      let connectionType = ICEConnectionType.UNKNOWN;

      stats.forEach((stat) => {
        if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
          // Check local and remote candidate types
          const localCandidate = Array.from(stats.values()).find(
            (s: any) => s.type === 'local-candidate' && s.id === stat.localCandidateId
          ) as any;

          const remoteCandidate = Array.from(stats.values()).find(
            (s: any) => s.type === 'remote-candidate' && s.id === stat.remoteCandidateId
          ) as any;

          if (localCandidate && remoteCandidate) {
            // Determine connection type
            if (
              localCandidate.candidateType === 'host' &&
              remoteCandidate.candidateType === 'host'
            ) {
              connectionType = ICEConnectionType.DIRECT;
            } else if (
              localCandidate.candidateType === 'srflx' ||
              remoteCandidate.candidateType === 'srflx'
            ) {
              connectionType = ICEConnectionType.STUN;
            } else if (localCandidate.candidateType === 'relay') {
              // Check protocol
              if (localCandidate.protocol === 'udp') {
                connectionType = ICEConnectionType.TURN_UDP;
              } else if (localCandidate.protocol === 'tcp') {
                connectionType = ICEConnectionType.TURN_TCP;
              }
            }

            console.log('[ICEManager] Connection established via:', connectionType);
            console.log('  Local:', localCandidate.candidateType, localCandidate.protocol);
            console.log('  Remote:', remoteCandidate.candidateType, remoteCandidate.protocol);

            this.emit('connection-type-detected', {
              type: connectionType,
              local: localCandidate,
              remote: remoteCandidate,
            });
          }
        }
      });
    } catch (error) {
      console.error('[ICEManager] Failed to analyze connection type:', error);
    }
  }

  /**
   * Perform ICE restart (for recovering failed connections)
   */
  async performICERestart(pc: RTCPeerConnection): Promise<void> {
    console.log('[ICEManager] Performing ICE restart...');

    try {
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);

      console.log('[ICEManager] ICE restart initiated');
      this.emit('ice-restart', { offer });

      return offer;
    } catch (error) {
      console.error('[ICEManager] ICE restart failed:', error);
      throw error;
    }
  }

  /**
   * Check if TURN server is needed (poor P2P connectivity)
   */
  shouldUseTURN(metrics: {
    packetLoss: number;
    rtt: number;
    jitter: number;
  }): boolean {
    // Use TURN if:
    // - High packet loss (> 10%)
    // - High RTT (> 300ms)
    // - High jitter (> 100ms)
    return metrics.packetLoss > 10 || metrics.rtt > 300 || metrics.jitter > 100;
  }

  /**
   * Enable/disable ICE trickling
   */
  setTrickling(enabled: boolean): void {
    this.trickling = enabled;
    console.log('[ICEManager] ICE trickling:', enabled ? 'enabled' : 'disabled');
  }

  /**
   * Get connection quality estimate based on connection type
   */
  getQualityEstimate(connectionType: ICEConnectionType): {
    quality: string;
    expectedRTT: number;
  } {
    switch (connectionType) {
      case ICEConnectionType.DIRECT:
        return { quality: 'excellent', expectedRTT: 10 };
      case ICEConnectionType.STUN:
        return { quality: 'good', expectedRTT: 30 };
      case ICEConnectionType.TURN_UDP:
        return { quality: 'fair', expectedRTT: 80 };
      case ICEConnectionType.TURN_TCP:
        return { quality: 'poor', expectedRTT: 150 };
      default:
        return { quality: 'unknown', expectedRTT: 0 };
    }
  }

  /**
   * Get recommended ICE servers based on location (future enhancement)
   */
  async getOptimalICEServers(): Promise<RTCIceServer[]> {
    // TODO: Implement geo-aware STUN/TURN server selection
    // For now, return default servers
    return this.iceServers;
  }
}
