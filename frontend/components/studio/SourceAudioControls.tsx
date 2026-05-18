'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import AudioMeter from './AudioMeter';
import { useAudioLevel } from '@/hooks/useAudioLevel';
import { useAudioProcessor } from '@/hooks/useAudioProcessor';

export interface Source {
  id: string;
  name: string;
  type: 'video' | 'audio' | 'screen' | 'media';
  stream: MediaStream | null;
  visible: boolean;
  volume?: number; // 0-100
  muted?: boolean;
}

// Advanced audio processing settings
export interface AdvancedAudioSettings {
  compressor?: {
    enabled: boolean;
    threshold: number; // -100 to 0 dB
    knee: number; // 0 to 40 dB
    ratio: number; // 1 to 20
    attack: number; // 0 to 1 seconds
    release: number; // 0 to 1 seconds
  };
  eq?: {
    enabled: boolean;
    low: number; // -40 to 40 dB
    mid: number; // -40 to 40 dB
    high: number; // -40 to 40 dB
  };
  limiter?: {
    enabled: boolean;
    threshold: number; // -20 to 0 dB
  };
  reverb?: {
    enabled: boolean;
    mix: number; // 0-100
  };
  echo?: {
    enabled: boolean;
    delay: number; // 0-1000 ms
    feedback: number; // 0-100
    mix: number; // 0-100
  };
}

export function SourceAudioControls({
  source,
  onVolumeChange,
  onToggleMute,
  advancedSettings,
  onAdvancedSettingsChange,
}: {
  source: Source;
  onVolumeChange?: (volume: number) => void;
  onToggleMute?: () => void;
  advancedSettings?: AdvancedAudioSettings;
  onAdvancedSettingsChange?: (settings: Partial<AdvancedAudioSettings>) => void;
}) {
  const volume = source.volume ?? 100;
  const muted = source.muted ?? false;
  const [noiseGate, setNoiseGate] = useState(30);
  const [gain, setGain] = useState(50);
  const [pan, setPan] = useState(50);
  const [lastVolume, setLastVolume] = useState(100); // Track last volume before muting

  // Tab state for audio controls
  const [activeTab, setActiveTab] = useState<'basic' | 'eq' | 'compressor' | 'fx'>('basic');

  // Use provided settings or default values
  const currentSettings = {
    compressor: {
      enabled: false,
      threshold: -24,
      knee: 30,
      ratio: 12,
      attack: 0.003,
      release: 0.25,
      ...advancedSettings?.compressor,
    },
    eq: {
      enabled: false,
      low: 0,
      mid: 0,
      high: 0,
      ...advancedSettings?.eq,
    },
    limiter: {
      enabled: true,
      threshold: -1,
      ...advancedSettings?.limiter,
    },
    reverb: {
      enabled: false,
      mix: 30,
      ...advancedSettings?.reverb,
    },
    echo: {
      enabled: false,
      delay: 300,
      feedback: 30,
      mix: 30,
      ...advancedSettings?.echo,
    },
  };

  // Volume is effectively 0 when muted or volume slider is at 0
  const isMuted = muted || volume === 0;

  // Update lastVolume when volume changes (but not to 0, unless user is manually setting it)
  useEffect(() => {
    if (volume > 0) {
      setLastVolume(volume);
    }
  }, [volume]);

  // Keep original audio tracks ALWAYS ENABLED for audio processing
  // The audio processor needs the source audio to apply effects
  // Muting is handled by the audio processor's output, not by disabling tracks
  useEffect(() => {
    if (!source.stream) return;

    const audioTracks = source.stream.getAudioTracks();
    const videoTracks = source.stream.getVideoTracks();

    // IMPORTANT: Keep audio tracks ALWAYS enabled so audio processor can process them
    // Muting/volume is controlled by the audio processor's output stream
    audioTracks.forEach((track, index) => {
      track.enabled = source.visible; // Only disable when source is hidden

      // Log track details for debugging (helpful for HDMI/external sources)
    });

    // Enable/disable video tracks based on visibility only
    // This works for ANY video source: camera, HDMI, screen share, etc.
    videoTracks.forEach((track, index) => {
      track.enabled = source.visible;

      // Log track details for debugging
    });

  }, [source.stream, source.visible, source.name, source.type]);

  // Apply real-time audio processing
  const { processedStream } = useAudioProcessor(source.stream, {
    volume,
    gain,
    pan,
    noiseGate,
    muted: isMuted,
    enabled: source.visible,
    // Advanced audio processing (optional)
    compressor: currentSettings.compressor,
    eq: currentSettings.eq,
    limiter: currentSettings.limiter,
    reverb: currentSettings.reverb,
    echo: currentSettings.echo,
  });

  // Hidden audio element to play the PROCESSED stream
  // This is where all the effects (volume, EQ, compressor, etc.) are actually applied
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement || !processedStream) return;

    audioElement.srcObject = processedStream;
    audioElement.play().catch(err => {
    });

    return () => {
      audioElement.srcObject = null;
    };
  }, [processedStream, source.name]);

  // Use audio level from the original stream (more reliable)
  // Don't use processedStream for monitoring to avoid initialization issues
  const audioLevel = useAudioLevel(source.stream, source.visible && !isMuted);

  // Detect audio clipping (levels above -3dB)
  const [isClipping, setIsClipping] = useState(false);
  const clippingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    // Audio clipping detection: levels > 95% (approximately -3dB)
    if (audioLevel > 95 && !isMuted) {
      setIsClipping(true);

      // Clear any existing timeout
      if (clippingTimeoutRef.current) {
        clearTimeout(clippingTimeoutRef.current);
      }

      // Reset clipping indicator after 2 seconds
      clippingTimeoutRef.current = setTimeout(() => {
        setIsClipping(false);
      }, 2000);
    }

    return () => {
      if (clippingTimeoutRef.current) {
        clearTimeout(clippingTimeoutRef.current);
      }
    };
  }, [audioLevel, isMuted]);

  // Handle mute toggle - set volume to 0 or restore last volume
  const handleMuteToggle = () => {
    if (isMuted) {
      // Unmuting - restore last volume (at least 50% if none saved)
      const restoreVolume = lastVolume > 0 ? lastVolume : 50;
      onVolumeChange?.(restoreVolume);
      // Clear muted flag if it was set
      if (muted) {
        onToggleMute?.();
      }
    } else {
      // Muting - save current volume (if > 0) and set to 0
      if (volume > 0) {
        setLastVolume(volume);
      }
      onVolumeChange?.(0);
    }
  };

  // Calculate color based on audio level
  const getLevelColor = () => {
    if (audioLevel > 85) return '#ef4444';
    if (audioLevel > 65) return '#f59e0b';
    return '#10b981';
  };

  return (
    <div className="mt-3">
      {/* Professional Mixing Console - Fully Functional Audio Processing */}
      <div className="relative w-full max-w-md bg-gradient-to-br from-[#262836]/98 to-[#1e1f2e]/98 border border-[#3a3d4e]/60 rounded-2xl p-4 shadow-xl backdrop-blur-sm">
        {/* Source Label - Makes it clear this is independent audio control */}
        <div className="absolute -top-2 -left-2 flex items-center gap-1 px-2 py-0.5 bg-opus-purple-500/20 border border-opus-purple-500/40 rounded-full shadow-lg">
          <Volume2 className="w-3 h-3 text-opus-purple-300" />
          <span className="text-[8px] font-bold text-opus-purple-300 uppercase tracking-wide" title="Independent audio mixer for this source only">
            {source.name.length > 15 ? `${source.name.substring(0, 15)}...` : source.name}
          </span>
        </div>

        {/* Clipping Warning Indicator */}
        {isClipping && (
          <div className="absolute -top-2 -right-2 flex items-center gap-1 px-2 py-0.5 bg-red-500/30 border border-red-500/60 rounded-full shadow-lg animate-pulse z-10">
            <div className="w-1.5 h-1.5 bg-red-500 rounded-full" />
            <span className="text-[8px] font-bold text-red-400 uppercase tracking-wide">CLIP!</span>
          </div>
        )}

        {/* Active Processing Indicator */}
        {processedStream && !isClipping && (
          <div className="absolute -top-2 -right-2 flex items-center gap-1 px-2 py-0.5 bg-green-500/20 border border-green-500/40 rounded-full shadow-lg">
            <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
            <span className="text-[8px] font-bold text-green-400 uppercase tracking-wide">Processing</span>
          </div>
        )}
        <div className="relative space-y-3">
          {/* Compact Waveform Display - Reactive to all audio parameters */}
          <div className="relative bg-[#0f1117]/60 border border-[#2a2d3e]/80 rounded-xl p-3 shadow-inner">
            {/* Waveform bars */}
            <div className="flex items-end justify-between gap-[1px] h-16">
              {Array.from({ length: 50 }).map((_, i) => {
                // Calculate combined effect of all audio parameters
                const volumeEffect = volume / 100; // 0-1
                const gainEffect = gain / 50; // 0-2 (50 = normal, 100 = 2x)

                // EQ effect: boost overall level if any band is increased
                const eqEffect = currentSettings.eq
                  ? 1 + ((currentSettings.eq.low + currentSettings.eq.mid + currentSettings.eq.high) / 300)
                  : 1;

                // Compressor effect: reduces peaks
                const compressorEffect = currentSettings.compressor?.enabled
                  ? 1 - ((currentSettings.compressor.ratio / 20) * 0.3) // Higher ratio = more compression
                  : 1;

                // Limiter effect: hard limit at threshold
                const limiterEffect = currentSettings.limiter?.enabled
                  ? Math.min(1, 1 + (currentSettings.limiter.threshold / 40)) // Reduces level based on threshold
                  : 1;

                // Reverb/Echo add slight presence
                const fxEffect = 1 +
                  (currentSettings.reverb?.enabled ? (currentSettings.reverb.mix / 200) : 0) +
                  (currentSettings.echo?.enabled ? (currentSettings.echo.mix / 200) : 0);

                // Combined level with all effects applied
                const processedLevel = audioLevel * volumeEffect * gainEffect * eqEffect * compressorEffect * limiterEffect * fxEffect;

                // Calculate bar height with some random variation for visual appeal
                const baseHeight = (i < (processedLevel / 100) * 50 ? processedLevel * 0.7 : 12);
                const barHeight = Math.max(10, baseHeight + Math.random() * 18);

                const isActive = i < (processedLevel / 100) * 50;
                return (
                  <div
                    key={i}
                    className="flex-1 rounded-t transition-all duration-75"
                    style={{
                      height: `${isMuted ? 10 : barHeight}%`,
                      background: isMuted
                        ? 'rgba(55, 65, 81, 0.4)'
                        : isActive
                        ? `linear-gradient(to top, ${getLevelColor()}, ${getLevelColor()}DD)`
                        : 'rgba(55, 65, 81, 0.4)',
                      boxShadow: isActive && !isMuted ? `0 0 3px ${getLevelColor()}` : 'none',
                    }}
                  />
                );
              })}
            </div>

            {/* Level indicator - Real-time audio level in dB scale */}
            <div className="flex items-center justify-between mt-2 px-0.5">
              <span className="text-[8px] font-mono text-gray-500 uppercase tracking-wider" title="Real-time audio level from source stream">Level</span>
              <div className="flex items-center gap-1.5">
                <div
                  className="w-1 h-1 rounded-full transition-all duration-75"
                  style={{
                    backgroundColor: isMuted ? '#6b7280' : getLevelColor(),
                    boxShadow: isMuted ? 'none' : `0 0 4px ${getLevelColor()}`,
                  }}
                />
                <span
                  className="text-[10px] font-bold font-mono transition-colors"
                  style={{ color: isMuted ? '#6b7280' : getLevelColor() }}
                  title={isMuted ? 'Muted' : `Audio level: ${Math.round(audioLevel)}% (-60 to 0 dB scale)`}
                >
                  {isMuted ? '-∞' : `${Math.round(audioLevel - 60)}`} dB
                </span>
              </div>
            </div>
          </div>

          {/* Tools Grid - Always Visible */}
          <div className="grid grid-cols-4 gap-1.5">
            {/* Speaker Button - Opens Basic tab */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setActiveTab('basic');
              }}
              className={`aspect-square rounded-lg flex items-center justify-center border transition-all ${
                activeTab === 'basic'
                  ? 'bg-opus-purple-500/20 border-opus-purple-500/40'
                  : 'bg-[#2a2d3e]/60 border-[#3a3d4e]/40 hover:border-opus-purple-500/40'
              }`}
              title="Basic Controls"
            >
              <Volume2 className="w-4 h-4 text-gray-400" />
            </button>

            {/* EQ Button */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setActiveTab('eq');
              }}
              className={`aspect-square rounded-lg flex items-center justify-center border transition-all ${
                activeTab === 'eq'
                  ? 'bg-opus-purple-500/20 border-opus-purple-500/40 shadow-md shadow-opus-purple-500/10'
                  : 'bg-[#2a2d3e]/60 border-[#3a3d4e]/40 hover:border-opus-purple-500/40'
              }`}
              title="Equalizer"
            >
              <span className={`text-[9px] font-bold ${activeTab === 'eq' ? 'text-opus-purple-300' : 'text-gray-400'}`}>EQ</span>
            </button>

            {/* Compressor Button */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setActiveTab('compressor');
              }}
              className={`aspect-square rounded-lg flex items-center justify-center border transition-all ${
                activeTab === 'compressor'
                  ? 'bg-opus-purple-500/20 border-opus-purple-500/40 shadow-md shadow-opus-purple-500/10'
                  : 'bg-[#2a2d3e]/60 border-[#3a3d4e]/40 hover:border-opus-purple-500/40'
              }`}
              title="Compressor"
            >
              <span className={`text-[9px] font-bold ${activeTab === 'compressor' ? 'text-opus-purple-300' : 'text-gray-400'}`}>CMP</span>
            </button>

            {/* FX Button */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setActiveTab('fx');
              }}
              className={`aspect-square rounded-lg flex items-center justify-center border transition-all ${
                activeTab === 'fx'
                  ? 'bg-opus-purple-500/20 border-opus-purple-500/40 shadow-md shadow-opus-purple-500/10'
                  : 'bg-[#2a2d3e]/60 border-[#3a3d4e]/40 hover:border-opus-purple-500/40'
              }`}
              title="FX & Effects"
            >
              <span className={`text-[9px] font-bold ${activeTab === 'fx' ? 'text-opus-purple-300' : 'text-gray-400'}`}>FX</span>
            </button>
          </div>

          {/* Tab Content */}
          <div className="space-y-2.5">
            {/* Basic Tab */}
            {activeTab === 'basic' && (
              <div className="space-y-2.5">

          {/* Compact Knobs */}
          <div className="grid grid-cols-2 gap-4">
            {/* Gain Knob */}
            <div className="space-y-1.5">
              <div className="relative w-full aspect-square max-w-[80px] mx-auto">
                <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                  <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                    <div
                      className="absolute top-1.5 left-1/2 w-0.5 h-4 bg-gradient-to-b from-orange-500 to-orange-600 rounded-full shadow-md shadow-orange-500/40"
                      style={{
                        transform: `translateX(-50%) rotate(${(gain - 50) * 2.7}deg)`,
                        transformOrigin: 'bottom center',
                      }}
                    />
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                    </div>
                  </div>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={gain}
                  onChange={(e) => {
                    e.stopPropagation();
                    setGain(parseInt(e.target.value));
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                />
              </div>
              <div className="text-center">
                <div className="text-[8px] font-bold text-gray-400 uppercase tracking-wider">Gain</div>
                <div className="text-xs font-mono text-white mt-0.5" title="Audio amplification: 0% = silent, 50% = normal, 100% = 2x boost">
                  {gain}%
                </div>
              </div>
            </div>

            {/* Pan Knob */}
            <div className="space-y-1.5">
              <div className="relative w-full aspect-square max-w-[80px] mx-auto">
                <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                  <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                    <div
                      className="absolute top-1.5 left-1/2 w-0.5 h-4 bg-gradient-to-b from-cyan-500 to-cyan-600 rounded-full shadow-md shadow-cyan-500/40"
                      style={{
                        transform: `translateX(-50%) rotate(${(pan - 50) * 2.7}deg)`,
                        transformOrigin: 'bottom center',
                      }}
                    />
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                    </div>
                  </div>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={pan}
                  onChange={(e) => {
                    e.stopPropagation();
                    setPan(parseInt(e.target.value));
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                />
              </div>
              <div className="text-center">
                <div className="text-[8px] font-bold text-gray-400 uppercase tracking-wider">Pan</div>
                <div className="text-xs font-mono text-white mt-0.5" title="Stereo positioning: L = left, C = center, R = right">
                  {pan < 48 ? 'L' : pan > 52 ? 'R' : 'C'} {Math.abs(pan - 50) * 2}
                </div>
              </div>
            </div>
          </div>

          {/* Compact Faders */}
          <div className="space-y-3">
            {/* Volume Fader */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleMuteToggle();
                    }}
                    className="p-0.5 hover:bg-white/5 rounded transition-colors"
                    title={isMuted ? 'Unmute' : 'Mute'}
                  >
                    {isMuted ? (
                      <VolumeX className="w-3.5 h-3.5 text-red-400" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 text-gray-400 hover:text-gray-300" />
                    )}
                  </button>
                  <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider" title="Output volume control">Volume</span>
                </div>
                <span className="text-[10px] font-mono font-bold text-white">
                  {volume}%
                </span>
              </div>
              <div className="relative h-2.5 bg-[#0f1117]/60 border border-[#3a3d4e]/40 rounded-lg overflow-hidden shadow-inner">
                {/* Volume fill */}
                <div
                  className="absolute inset-y-0 left-0 transition-all duration-150"
                  style={{
                    width: `${volume}%`,
                    background: `linear-gradient(to right,
                      ${volume > 85 ? '#ef4444' : volume > 70 ? '#f59e0b' : '#8b5cf6'},
                      ${volume > 85 ? '#dc2626' : volume > 70 ? '#d97706' : '#7c3aed'}
                    )`,
                    boxShadow: `0 0 8px ${volume > 85 ? '#ef444460' : volume > 70 ? '#f59e0b60' : '#8b5cf660'}`,
                  }}
                />
                {/* Slider thumb */}
                <div
                  className="absolute top-1/2 -translate-y-1/2 w-4 h-4 transition-all duration-150"
                  style={{ left: `calc(${volume}% - 8px)` }}
                >
                  <div className="w-full h-full rounded-full bg-gradient-to-br from-white to-gray-300 border-2 border-gray-600 shadow-lg" />
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={volume}
                  onChange={(e) => {
                    e.stopPropagation();
                    onVolumeChange?.(parseInt(e.target.value));
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                />
              </div>
            </div>

            {/* Noise Gate Fader */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[9px] font-bold text-gray-400 uppercase tracking-wider" title="Mutes audio below this threshold to reduce background noise">Noise Gate</span>
                <span className="text-[10px] font-mono font-bold text-white">{noiseGate}%</span>
              </div>
              <div className="relative h-2.5 bg-[#0f1117]/60 border border-[#3a3d4e]/40 rounded-lg overflow-hidden shadow-inner">
                {/* Gate fill */}
                <div
                  className="absolute inset-y-0 left-0 bg-gradient-to-r from-gray-600 to-gray-500 transition-all duration-150"
                  style={{
                    width: `${noiseGate}%`,
                    boxShadow: '0 0 8px rgba(107, 114, 128, 0.5)',
                  }}
                />
                {/* Slider thumb */}
                <div
                  className="absolute top-1/2 -translate-y-1/2 w-4 h-4 transition-all duration-150"
                  style={{ left: `calc(${noiseGate}% - 8px)` }}
                >
                  <div className="w-full h-full rounded-full bg-gradient-to-br from-white to-gray-300 border border-gray-600 shadow-lg" />
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={noiseGate}
                  onChange={(e) => {
                    e.stopPropagation();
                    setNoiseGate(parseInt(e.target.value));
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                />
              </div>
            </div>
          </div>
              </div>
            )}

            {/* EQ Tab */}
            {activeTab === 'eq' && (
              <div className="space-y-3">
                <div className="bg-gradient-to-br from-white/5 to-white/[0.02] border border-white/10 rounded-xl p-4 backdrop-blur-sm">
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-sm font-bold text-opus-purple-300 uppercase tracking-wide">
                      Equalizer
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onAdvancedSettingsChange?.({
                          eq: {
                            ...currentSettings.eq,
                            enabled: !currentSettings.eq.enabled,
                          },
                        });
                      }}
                      className={`px-3 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wide transition-all ${
                        currentSettings.eq?.enabled
                          ? 'bg-opus-purple-500/30 text-opus-purple-200 border border-opus-purple-500/50 shadow-lg shadow-opus-purple-500/20'
                          : 'bg-white/5 text-gray-500 border border-white/10 hover:border-white/20'
                      }`}
                    >
                      {currentSettings.eq?.enabled ? '● ON' : 'OFF'}
                    </button>
                  </div>

                  <div className={`space-y-4 ${!currentSettings.eq?.enabled && 'opacity-40 pointer-events-none'}`}>
                    {/* Frequency Response Curve Visualization */}
                      <div className="h-24 bg-black/30 rounded-lg border border-white/5 p-2 relative overflow-hidden">
                        <svg className="w-full h-full" viewBox="0 0 300 80" preserveAspectRatio="none">
                          {/* Grid lines */}
                          <line x1="0" y1="40" x2="300" y2="40" stroke="rgba(255,255,255,0.1)" strokeWidth="1" strokeDasharray="4"/>
                          <line x1="100" y1="0" x2="100" y2="80" stroke="rgba(255,255,255,0.05)" strokeWidth="1"/>
                          <line x1="200" y1="0" x2="200" y2="80" stroke="rgba(255,255,255,0.05)" strokeWidth="1"/>

                          {/* EQ Curve */}
                          <path
                            d={`M 0,40 Q 100,${40 - (currentSettings.eq?.low || 0) / 2} 100,${40 - (currentSettings.eq?.low || 0) / 2} T 200,${40 - (currentSettings.eq?.mid || 0) / 2} T 300,${40 - (currentSettings.eq?.high || 0) / 2}`}
                            fill="none"
                            stroke="url(#eqGradient)"
                            strokeWidth="3"
                            strokeLinecap="round"
                          />
                          <defs>
                            <linearGradient id="eqGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                              <stop offset="0%" stopColor="rgba(124, 58, 237, 0.8)" />
                              <stop offset="50%" stopColor="rgba(245, 158, 11, 0.8)" />
                              <stop offset="100%" stopColor="rgba(59, 130, 246, 0.8)" />
                            </linearGradient>
                          </defs>
                        </svg>
                        <div className="absolute bottom-1 left-0 right-0 flex justify-between px-3">
                          <span className="text-[8px] text-gray-500">200Hz</span>
                          <span className="text-[8px] text-gray-500">1kHz</span>
                          <span className="text-[8px] text-gray-500">3kHz</span>
                        </div>
                      </div>

                      {/* Circular Knobs Grid - Proper Rotary Style */}
                      <div className="grid grid-cols-3 gap-6">
                        {/* Low Band Knob */}
                        <div className="space-y-2">
                          <div className="relative w-full aspect-square max-w-[100px] mx-auto">
                            <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                              <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                                {/* Rotating indicator */}
                                <div
                                  className="absolute top-2 left-1/2 w-0.5 h-5 bg-gradient-to-b from-purple-500 to-purple-600 rounded-full shadow-md shadow-purple-500/40"
                                  style={{
                                    transform: `translateX(-50%) rotate(${((currentSettings.eq?.low || 0) + 40) * 135 / 80 - 135}deg)`,
                                    transformOrigin: 'bottom center',
                                  }}
                                />
                                <div className="absolute inset-0 flex items-center justify-center">
                                  <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                                </div>
                              </div>
                            </div>
                            <input
                              type="range"
                              min="-40"
                              max="40"
                              value={currentSettings.eq?.low || 0}
                              onChange={(e) => {
                                e.stopPropagation();
                                onAdvancedSettingsChange?.({
                                  eq: { ...currentSettings.eq, low: parseInt(e.target.value) },
                                });
                              }}
                              disabled={!currentSettings.eq?.enabled}
                              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                            />
                          </div>
                          <div className="text-center">
                            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">Low</div>
                            <div className="text-xs font-mono text-opus-purple-300 font-bold mt-0.5">
                              {currentSettings.eq?.low > 0 ? '+' : ''}{currentSettings.eq?.low?.toFixed(0) || 0}dB
                            </div>
                            <div className="text-[8px] text-gray-500">200Hz</div>
                          </div>
                        </div>

                        {/* Mid Band Knob */}
                        <div className="space-y-2">
                          <div className="relative w-full aspect-square max-w-[100px] mx-auto">
                            <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                              <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                                {/* Rotating indicator */}
                                <div
                                  className="absolute top-2 left-1/2 w-0.5 h-5 bg-gradient-to-b from-orange-500 to-orange-600 rounded-full shadow-md shadow-orange-500/40"
                                  style={{
                                    transform: `translateX(-50%) rotate(${((currentSettings.eq?.mid || 0) + 40) * 135 / 80 - 135}deg)`,
                                    transformOrigin: 'bottom center',
                                  }}
                                />
                                <div className="absolute inset-0 flex items-center justify-center">
                                  <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                                </div>
                              </div>
                            </div>
                            <input
                              type="range"
                              min="-40"
                              max="40"
                              value={currentSettings.eq?.mid || 0}
                              onChange={(e) => {
                                e.stopPropagation();
                                onAdvancedSettingsChange?.({
                                  eq: { ...currentSettings.eq, mid: parseInt(e.target.value) },
                                });
                              }}
                              disabled={!currentSettings.eq?.enabled}
                              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                            />
                          </div>
                          <div className="text-center">
                            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">Mid</div>
                            <div className="text-xs font-mono text-opus-gold-400 font-bold mt-0.5">
                              {currentSettings.eq?.mid > 0 ? '+' : ''}{currentSettings.eq?.mid?.toFixed(0) || 0}dB
                            </div>
                            <div className="text-[8px] text-gray-500">1kHz</div>
                          </div>
                        </div>

                        {/* High Band Knob */}
                        <div className="space-y-2">
                          <div className="relative w-full aspect-square max-w-[100px] mx-auto">
                            <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                              <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                                {/* Rotating indicator */}
                                <div
                                  className="absolute top-2 left-1/2 w-0.5 h-5 bg-gradient-to-b from-cyan-500 to-cyan-600 rounded-full shadow-md shadow-cyan-500/40"
                                  style={{
                                    transform: `translateX(-50%) rotate(${((currentSettings.eq?.high || 0) + 40) * 135 / 80 - 135}deg)`,
                                    transformOrigin: 'bottom center',
                                  }}
                                />
                                <div className="absolute inset-0 flex items-center justify-center">
                                  <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                                </div>
                              </div>
                            </div>
                            <input
                              type="range"
                              min="-40"
                              max="40"
                              value={currentSettings.eq?.high || 0}
                              onChange={(e) => {
                                e.stopPropagation();
                                onAdvancedSettingsChange?.({
                                  eq: { ...currentSettings.eq, high: parseInt(e.target.value) },
                                });
                              }}
                              disabled={!currentSettings.eq?.enabled}
                              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                            />
                          </div>
                          <div className="text-center">
                            <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">High</div>
                            <div className="text-xs font-mono text-blue-400 font-bold mt-0.5">
                              {currentSettings.eq?.high > 0 ? '+' : ''}{currentSettings.eq?.high?.toFixed(0) || 0}dB
                            </div>
                            <div className="text-[8px] text-gray-500">3kHz</div>
                          </div>
                        </div>
                      </div>
                    </div>
                </div>
              </div>
            )}

            {/* Compressor Tab */}
            {activeTab === 'compressor' && (
              <div className="space-y-3">
                <div className="bg-gradient-to-br from-white/5 to-white/[0.02] border border-white/10 rounded-xl p-4 backdrop-blur-sm">
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-sm font-bold text-opus-purple-300 uppercase tracking-wide">
                      Compressor
                    </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onAdvancedSettingsChange?.({
                            compressor: {
                              ...currentSettings.compressor,
                              enabled: !currentSettings.compressor?.enabled,
                            },
                          });
                        }}
                        className={`px-3 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wide transition-all ${
                          currentSettings.compressor?.enabled
                            ? 'bg-opus-purple-500/30 text-opus-purple-200 border border-opus-purple-500/50 shadow-lg shadow-opus-purple-500/20'
                            : 'bg-white/5 text-gray-500 border border-white/10 hover:border-white/20'
                        }`}
                      >
                        {currentSettings.compressor?.enabled ? '● ON' : 'OFF'}
                      </button>
                    </div>

                    <div className={`space-y-4 ${!currentSettings.compressor?.enabled && 'opacity-40 pointer-events-none'}`}>
                      {/* Visual Meter Display with Dynamic Waveform */}
                      <div className="h-16 bg-black/40 rounded-lg border border-white/10 p-2 relative overflow-hidden">
                        <div className="absolute inset-0 bg-gradient-to-r from-opus-purple-500/10 via-opus-purple-400/5 to-opus-gold-500/10" />

                        {/* Dynamic Waveform Visualization */}
                        <svg className="absolute inset-0 w-full h-full" viewBox="0 0 300 60" preserveAspectRatio="none">
                          <defs>
                            <linearGradient id="waveGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                              <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.6" />
                              <stop offset="50%" stopColor="#A78BFA" stopOpacity="0.4" />
                              <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.6" />
                            </linearGradient>
                          </defs>

                          {(() => {
                            // Calculate waveform based on compressor parameters
                            const threshold = (currentSettings.compressor?.threshold || -24) + 100; // 0-100
                            const ratio = (currentSettings.compressor?.ratio || 4) / 20; // 0-1
                            const attack = (currentSettings.compressor?.attack || 10) / 100; // 0-1
                            const release = (currentSettings.compressor?.release || 100) / 500; // 0-1

                            // Amplitude affected by threshold (higher threshold = lower amplitude)
                            const amplitude = 20 * (1 - threshold / 200);

                            // Compression amount affected by ratio (higher ratio = more compression)
                            const compression = ratio * 0.5;

                            // Generate waveform path
                            let path = 'M 0 30 ';
                            const points = 60;

                            for (let i = 0; i <= points; i++) {
                              const x = (i / points) * 300;
                              const freq = 0.1 + attack * 0.1; // Attack affects frequency
                              const decay = 1 - (i / points) * release * 0.3; // Release affects decay

                              // Create sine wave with compression effect
                              const baseWave = Math.sin(i * freq) * amplitude * decay;

                              // Apply compression (reduce peaks)
                              const compressedWave = baseWave * (1 - compression * Math.abs(baseWave) / amplitude);

                              const y = 30 + compressedWave;
                              path += `L ${x} ${y} `;
                            }

                            return (
                              <>
                                {/* Waveform stroke */}
                                <path
                                  d={path}
                                  fill="none"
                                  stroke="url(#waveGradient)"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />

                                {/* Waveform fill area */}
                                <path
                                  d={`${path} L 300 30 L 0 30 Z`}
                                  fill="url(#waveGradient)"
                                  opacity="0.2"
                                />
                              </>
                            );
                          })()}
                        </svg>

                        {/* Label overlay */}
                        <div className="absolute top-1 left-2">
                          <span className="text-[8px] text-gray-500 font-mono tracking-wider">COMPRESSION</span>
                        </div>
                      </div>

                      {/* Knob-style Controls Grid */}
                      <div className="grid grid-cols-2 gap-6">
                          {/* Threshold Knob */}
                          <div className="space-y-2">
                            <div className="relative w-full aspect-square max-w-[90px] mx-auto">
                              <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                                <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                                  <div
                                    className="absolute top-2 left-1/2 w-0.5 h-4 bg-gradient-to-b from-purple-500 to-purple-600 rounded-full shadow-md shadow-purple-500/40"
                                    style={{
                                      transform: `translateX(-50%) rotate(${((currentSettings.compressor?.threshold || -24) + 100) * 270 / 100 - 135}deg)`,
                                      transformOrigin: 'bottom center',
                                    }}
                                  />
                                  <div className="absolute inset-0 flex items-center justify-center">
                                    <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                                  </div>
                                </div>
                              </div>
                              <input
                                type="range"
                                min="-100"
                                max="0"
                                value={currentSettings.compressor?.threshold || -24}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  onAdvancedSettingsChange?.({
                                    compressor: { ...currentSettings.compressor, threshold: parseInt(e.target.value) },
                                  });
                                }}
                                disabled={!currentSettings.compressor?.enabled}
                                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                              />
                            </div>
                            <div className="text-center">
                              <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">Threshold</div>
                              <div className="text-xs font-mono text-opus-purple-300 font-bold mt-0.5">
                                {currentSettings.compressor?.threshold?.toFixed(0) || -24}dB
                              </div>
                            </div>
                          </div>

                          {/* Ratio Knob */}
                          <div className="space-y-2">
                            <div className="relative w-full aspect-square max-w-[90px] mx-auto">
                              <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                                <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                                  <div
                                    className="absolute top-2 left-1/2 w-0.5 h-4 bg-gradient-to-b from-orange-500 to-orange-600 rounded-full shadow-md shadow-orange-500/40"
                                    style={{
                                      transform: `translateX(-50%) rotate(${((currentSettings.compressor?.ratio || 12) - 1) * 270 / 19 - 135}deg)`,
                                      transformOrigin: 'bottom center',
                                    }}
                                  />
                                  <div className="absolute inset-0 flex items-center justify-center">
                                    <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                                  </div>
                                </div>
                              </div>
                              <input
                                type="range"
                                min="1"
                                max="20"
                                step="0.1"
                                value={currentSettings.compressor?.ratio || 12}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  onAdvancedSettingsChange?.({
                                    compressor: { ...currentSettings.compressor, ratio: parseFloat(e.target.value) },
                                  });
                                }}
                                disabled={!currentSettings.compressor?.enabled}
                                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                              />
                            </div>
                            <div className="text-center">
                              <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">Ratio</div>
                              <div className="text-xs font-mono text-opus-gold-400 font-bold mt-0.5">
                                {currentSettings.compressor?.ratio?.toFixed(1) || 12}:1
                              </div>
                            </div>
                          </div>

                          {/* Attack Knob */}
                          <div className="space-y-2">
                            <div className="relative w-full aspect-square max-w-[90px] mx-auto">
                              <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                                <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                                  <div
                                    className="absolute top-2 left-1/2 w-0.5 h-4 bg-gradient-to-b from-green-500 to-green-600 rounded-full shadow-md shadow-green-500/40"
                                    style={{
                                      transform: `translateX(-50%) rotate(${(currentSettings.compressor?.attack || 0.003) * 270 - 135}deg)`,
                                      transformOrigin: 'bottom center',
                                    }}
                                  />
                                  <div className="absolute inset-0 flex items-center justify-center">
                                    <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                                  </div>
                                </div>
                              </div>
                              <input
                                type="range"
                                min="0"
                                max="1"
                                step="0.001"
                                value={currentSettings.compressor?.attack || 0.003}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  onAdvancedSettingsChange?.({
                                    compressor: { ...currentSettings.compressor, attack: parseFloat(e.target.value) },
                                  });
                                }}
                                disabled={!currentSettings.compressor?.enabled}
                                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                              />
                            </div>
                            <div className="text-center">
                              <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">Attack</div>
                              <div className="text-xs font-mono text-green-400 font-bold mt-0.5">
                                {((currentSettings.compressor?.attack || 0.003) * 1000).toFixed(0)}ms
                              </div>
                            </div>
                          </div>

                          {/* Release Knob */}
                          <div className="space-y-2">
                            <div className="relative w-full aspect-square max-w-[90px] mx-auto">
                              <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                                <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                                  <div
                                    className="absolute top-2 left-1/2 w-0.5 h-4 bg-gradient-to-b from-cyan-500 to-cyan-600 rounded-full shadow-md shadow-cyan-500/40"
                                    style={{
                                      transform: `translateX(-50%) rotate(${(currentSettings.compressor?.release || 0.25) * 270 - 135}deg)`,
                                      transformOrigin: 'bottom center',
                                    }}
                                  />
                                  <div className="absolute inset-0 flex items-center justify-center">
                                    <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                                  </div>
                                </div>
                              </div>
                              <input
                                type="range"
                                min="0"
                                max="1"
                                step="0.001"
                                value={currentSettings.compressor?.release || 0.25}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  onAdvancedSettingsChange?.({
                                    compressor: { ...currentSettings.compressor, release: parseFloat(e.target.value) },
                                  });
                                }}
                                disabled={!currentSettings.compressor?.enabled}
                                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                              />
                            </div>
                            <div className="text-center">
                              <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">Release</div>
                              <div className="text-xs font-mono text-blue-400 font-bold mt-0.5">
                                {((currentSettings.compressor?.release || 0.25) * 1000).toFixed(0)}ms
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                  </div>
                </div>
            )}

            {/* FX Tab */}
            {activeTab === 'fx' && (
              <div className="space-y-3">
                {/* Limiter Section */}
                  <div className="bg-gradient-to-br from-white/5 to-white/[0.02] border border-white/10 rounded-xl p-4 backdrop-blur-sm">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm font-bold text-opus-purple-300 uppercase tracking-wide">
                        Limiter
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onAdvancedSettingsChange?.({
                            limiter: {
                              ...currentSettings.limiter,
                              enabled: !currentSettings.limiter?.enabled,
                            },
                          });
                        }}
                        className={`px-3 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wide transition-all ${
                          currentSettings.limiter?.enabled
                            ? 'bg-opus-purple-500/30 text-opus-purple-200 border border-opus-purple-500/50 shadow-lg shadow-opus-purple-500/20'
                            : 'bg-white/5 text-gray-500 border border-white/10 hover:border-white/20'
                        }`}
                      >
                        {currentSettings.limiter?.enabled ? '● ON' : 'OFF'}
                      </button>
                    </div>

                    <div className={`${!currentSettings.limiter?.enabled && 'opacity-40 pointer-events-none'}`}>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] text-gray-400 uppercase tracking-wide">Threshold</span>
                        <span className="text-[11px] font-mono text-red-400 font-bold">
                          {currentSettings.limiter?.threshold?.toFixed(1) || -1} dB
                        </span>
                      </div>
                      <div className="relative h-10 pt-2">
                        {/* Track with gradient */}
                        <div className="absolute top-2 w-full h-2 bg-gradient-to-r from-green-500/20 via-yellow-500/20 to-red-500/20 rounded-full border border-white/5" />

                        {/* Triangular knob pointing up from bottom */}
                        <div
                          className="absolute bottom-0 w-5 h-6 transition-all duration-150"
                          style={{ left: `calc(${((currentSettings.limiter?.threshold || -1) + 20) / 20 * 100}% - 10px)` }}
                        >
                          {/* Triangle pointing up */}
                          <svg className="w-full h-full" viewBox="0 0 20 24">
                            <path
                              d="M10 0 L20 24 L0 24 Z"
                              fill="rgba(200, 200, 210, 0.9)"
                              stroke="rgba(180, 180, 190, 0.6)"
                              strokeWidth="1"
                            />
                          </svg>
                        </div>

                        <input
                          type="range"
                          min="-20"
                          max="0"
                          step="0.1"
                          value={currentSettings.limiter?.threshold || -1}
                          onChange={(e) => {
                            e.stopPropagation();
                            onAdvancedSettingsChange?.({
                              limiter: { ...currentSettings.limiter, threshold: parseFloat(e.target.value) },
                            });
                          }}
                          disabled={!currentSettings.limiter?.enabled}
                          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Reverb Section */}
                  <div className="bg-gradient-to-br from-white/5 to-white/[0.02] border border-white/10 rounded-xl p-4 backdrop-blur-sm">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm font-bold text-opus-purple-300 uppercase tracking-wide">
                        Reverb
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onAdvancedSettingsChange?.({
                            reverb: {
                              ...currentSettings.reverb,
                              enabled: !currentSettings.reverb?.enabled,
                            },
                          });
                        }}
                        className={`px-2.5 py-1 rounded text-[10px] font-bold uppercase tracking-wide transition-all ${
                          currentSettings.reverb?.enabled
                            ? 'bg-opus-purple-500/30 text-opus-purple-200 border border-opus-purple-500/50'
                            : 'bg-white/5 text-gray-500 border border-white/10'
                        }`}
                      >
                        {currentSettings.reverb?.enabled ? 'ON' : 'OFF'}
                      </button>
                    </div>

                    <div className={`${!currentSettings.reverb?.enabled && 'opacity-40 pointer-events-none'}`}>
                      <div className="relative w-full aspect-square max-w-[120px] mx-auto">
                        <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                          <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                            {/* Rotating indicator */}
                            <div
                              className="absolute top-2 left-1/2 w-0.5 h-6 bg-gradient-to-b from-purple-500 to-purple-600 rounded-full shadow-md shadow-purple-500/40"
                              style={{
                                transform: `translateX(-50%) rotate(${(currentSettings.reverb?.mix || 30) * 2.7 - 135}deg)`,
                                transformOrigin: 'bottom center',
                              }}
                            />
                            <div className="absolute inset-0 flex items-center justify-center">
                              <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                            </div>
                          </div>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="100"
                          value={currentSettings.reverb?.mix || 30}
                          onChange={(e) => {
                            e.stopPropagation();
                            onAdvancedSettingsChange?.({
                              reverb: { ...currentSettings.reverb, mix: parseInt(e.target.value) },
                            });
                          }}
                          disabled={!currentSettings.reverb?.enabled}
                          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                        />
                      </div>
                      <div className="text-center mt-3">
                        <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">Mix</div>
                        <div className="text-sm font-mono text-opus-purple-300 font-bold mt-1">
                          {currentSettings.reverb?.mix || 30}%
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Echo Section */}
                  <div className="bg-gradient-to-br from-white/5 to-white/[0.02] border border-white/10 rounded-xl p-4 backdrop-blur-sm">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm font-bold text-opus-gold-300 uppercase tracking-wide">
                        Echo
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onAdvancedSettingsChange?.({
                            echo: {
                              ...currentSettings.echo,
                              enabled: !currentSettings.echo?.enabled,
                            },
                          });
                        }}
                        className={`px-2.5 py-1 rounded text-[10px] font-bold uppercase tracking-wide transition-all ${
                          currentSettings.echo?.enabled
                            ? 'bg-opus-gold-500/30 text-opus-gold-200 border border-opus-gold-500/50'
                            : 'bg-white/5 text-gray-500 border border-white/10'
                        }`}
                      >
                        {currentSettings.echo?.enabled ? 'ON' : 'OFF'}
                      </button>
                    </div>

                    <div className={`grid grid-cols-2 gap-4 ${!currentSettings.echo?.enabled && 'opacity-40 pointer-events-none'}`}>
                      {/* Delay Knob */}
                      <div>
                        <div className="relative w-full aspect-square max-w-[120px] mx-auto">
                          <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                            <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                              {/* Rotating indicator */}
                              <div
                                className="absolute top-2 left-1/2 w-0.5 h-6 bg-gradient-to-b from-orange-500 to-orange-600 rounded-full shadow-md shadow-orange-500/40"
                                style={{
                                  transform: `translateX(-50%) rotate(${((currentSettings.echo?.delay || 300) / 1000) * 270 - 135}deg)`,
                                  transformOrigin: 'bottom center',
                                }}
                              />
                              <div className="absolute inset-0 flex items-center justify-center">
                                <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                              </div>
                            </div>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="1000"
                            step="10"
                            value={currentSettings.echo?.delay || 300}
                            onChange={(e) => {
                              e.stopPropagation();
                              onAdvancedSettingsChange?.({
                                echo: { ...currentSettings.echo, delay: parseInt(e.target.value) },
                              });
                            }}
                            disabled={!currentSettings.echo?.enabled}
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                          />
                        </div>
                        <div className="text-center mt-3">
                          <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">Delay</div>
                          <div className="text-sm font-mono text-opus-gold-400 font-bold mt-1">
                            {currentSettings.echo?.delay || 300}ms
                          </div>
                        </div>
                      </div>

                      {/* Mix Knob */}
                      <div>
                        <div className="relative w-full aspect-square max-w-[120px] mx-auto">
                          <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3a3d4e]/60 to-[#2a2d3e]/60 border border-[#4a4d5e]/40 shadow-lg">
                            <div className="absolute inset-2 rounded-full bg-gradient-to-br from-[#1a1d2e] to-[#0f1117] border border-[#3a3d4e]/30">
                              {/* Rotating indicator */}
                              <div
                                className="absolute top-2 left-1/2 w-0.5 h-6 bg-gradient-to-b from-cyan-500 to-cyan-600 rounded-full shadow-md shadow-cyan-500/40"
                                style={{
                                  transform: `translateX(-50%) rotate(${(currentSettings.echo?.mix || 30) * 2.7 - 135}deg)`,
                                  transformOrigin: 'bottom center',
                                }}
                              />
                              <div className="absolute inset-0 flex items-center justify-center">
                                <div className="w-2 h-2 rounded-full bg-gradient-to-br from-[#2a2d3e] to-[#1a1d2e] border border-[#4a4d5e]/50" />
                              </div>
                            </div>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="100"
                            value={currentSettings.echo?.mix || 30}
                            onChange={(e) => {
                              e.stopPropagation();
                              onAdvancedSettingsChange?.({
                                echo: { ...currentSettings.echo, mix: parseInt(e.target.value) },
                              });
                            }}
                            disabled={!currentSettings.echo?.enabled}
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 rounded-full"
                          />
                        </div>
                        <div className="text-center mt-3">
                          <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">Mix</div>
                          <div className="text-sm font-mono text-blue-400 font-bold mt-1">
                            {currentSettings.echo?.mix || 30}%
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
            )}
          </div>
        </div>
      </div>

      {/* Hidden audio element to play the processed stream with all effects applied */}
      <audio
        ref={audioRef}
        autoPlay
        playsInline
        style={{ display: 'none' }}
      />
    </div>
  );
}
