/**
 * ConnectionIndicator - Visual connection quality indicator
 * Shows connection state and quality with Discord-like signal bars
 */

'use client';

import { useState, useEffect } from 'react';
import { ConnectionQuality, ConnectionState } from '@/lib/connection/types';
import { Wifi, WifiOff, AlertCircle, Loader2 } from 'lucide-react';

interface ConnectionIndicatorProps {
  quality: ConnectionQuality;
  state: ConnectionState;
  rtt?: number;
  packetLoss?: number;
  bitrate?: number;
  showDetails?: boolean;
  showLabel?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export default function ConnectionIndicator({
  quality,
  state,
  rtt = 0,
  packetLoss = 0,
  bitrate = 0,
  showDetails = false,
  showLabel = false,
  size = 'md',
  className = '',
}: ConnectionIndicatorProps) {
  const [showTooltip, setShowTooltip] = useState(false);

  // Get color based on quality
  const getColor = (): string => {
    switch (quality) {
      case ConnectionQuality.EXCELLENT:
        return 'text-green-500';
      case ConnectionQuality.GOOD:
        return 'text-green-400';
      case ConnectionQuality.FAIR:
        return 'text-yellow-500';
      case ConnectionQuality.POOR:
        return 'text-red-500';
      case ConnectionQuality.OFFLINE:
        return 'text-gray-500';
      default:
        return 'text-gray-400';
    }
  };

  // Get background color
  const getBgColor = (): string => {
    switch (quality) {
      case ConnectionQuality.EXCELLENT:
        return 'bg-green-500';
      case ConnectionQuality.GOOD:
        return 'bg-green-400';
      case ConnectionQuality.FAIR:
        return 'bg-yellow-500';
      case ConnectionQuality.POOR:
        return 'bg-red-500';
      case ConnectionQuality.OFFLINE:
        return 'bg-gray-500';
      default:
        return 'bg-gray-400';
    }
  };

  // Get number of signal bars
  const getBars = (): number => {
    switch (quality) {
      case ConnectionQuality.EXCELLENT: return 4;
      case ConnectionQuality.GOOD: return 3;
      case ConnectionQuality.FAIR: return 2;
      case ConnectionQuality.POOR: return 1;
      default: return 0;
    }
  };

  // Get size classes
  const getSizeClasses = () => {
    switch (size) {
      case 'sm':
        return { icon: 'w-4 h-4', bar: 'w-0.5', text: 'text-xs' };
      case 'md':
        return { icon: 'w-5 h-5', bar: 'w-0.5', text: 'text-sm' };
      case 'lg':
        return { icon: 'w-6 h-6', bar: 'w-1', text: 'text-base' };
    }
  };

  // Check if connecting/reconnecting
  const isConnecting =
    state === ConnectionState.CONNECTING ||
    state === ConnectionState.RECONNECTING ||
    state === ConnectionState.INITIALIZING;

  const bars = getBars();
  const colorClass = getColor();
  const bgColor = getBgColor();
  const sizeClasses = getSizeClasses();

  return (
    <div
      className={`relative flex items-center gap-2 ${className}`}
      onMouseEnter={() => setShowTooltip(true)}
      onMouseLeave={() => setShowTooltip(false)}
    >
      {/* Icon */}
      <div className="relative">
        {isConnecting ? (
          <Loader2 className={`${sizeClasses.icon} ${colorClass} animate-spin`} />
        ) : quality === ConnectionQuality.OFFLINE ? (
          <WifiOff className={`${sizeClasses.icon} ${colorClass}`} />
        ) : quality === ConnectionQuality.POOR ? (
          <AlertCircle className={`${sizeClasses.icon} ${colorClass}`} />
        ) : (
          <Wifi className={`${sizeClasses.icon} ${colorClass}`} />
        )}

        {/* Signal bars overlay (only for non-offline states) */}
        {!isConnecting && quality !== ConnectionQuality.OFFLINE && (
          <div className="absolute bottom-0 right-0 flex gap-px">
            {[1, 2, 3, 4].map((bar) => (
              <div
                key={bar}
                className={`${sizeClasses.bar} ${
                  bar <= bars ? bgColor : 'bg-gray-600'
                } rounded-sm`}
                style={{ height: `${bar * (size === 'sm' ? 2 : size === 'lg' ? 4 : 3)}px` }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Label */}
      {showLabel && (
        <span className={`${sizeClasses.text} font-medium ${colorClass} capitalize`}>
          {isConnecting ? state : quality}
        </span>
      )}

      {/* Details */}
      {showDetails && !isConnecting && quality !== ConnectionQuality.OFFLINE && (
        <div className={`${sizeClasses.text} text-gray-400`}>
          {rtt}ms • {packetLoss.toFixed(1)}% loss
        </div>
      )}

      {/* Tooltip */}
      {showTooltip && (
        <div className="absolute top-full left-0 mt-2 z-50 w-64">
          <div className="bg-gray-900 border border-gray-700 rounded-lg p-3 shadow-xl">
            {/* Header */}
            <div className="flex items-center gap-2 mb-2">
              <div className={`w-2 h-2 rounded-full ${bgColor}`} />
              <span className="text-white font-semibold capitalize">
                {isConnecting ? state.replace(/-/g, ' ') : quality}
              </span>
            </div>

            {/* Stats */}
            {!isConnecting && quality !== ConnectionQuality.OFFLINE && (
              <div className="space-y-1 text-xs text-gray-400">
                <div className="flex justify-between">
                  <span>Latency:</span>
                  <span className="text-white">{rtt}ms</span>
                </div>
                <div className="flex justify-between">
                  <span>Packet Loss:</span>
                  <span className="text-white">{packetLoss.toFixed(1)}%</span>
                </div>
                {bitrate > 0 && (
                  <div className="flex justify-between">
                    <span>Bitrate:</span>
                    <span className="text-white">{bitrate}kbps</span>
                  </div>
                )}
              </div>
            )}

            {/* State message */}
            {isConnecting && (
              <p className="text-xs text-gray-400">
                Establishing connection...
              </p>
            )}

            {quality === ConnectionQuality.OFFLINE && (
              <p className="text-xs text-gray-400">
                No connection detected
              </p>
            )}

            {/* Tooltip arrow */}
            <div className="absolute -top-1 left-4 w-2 h-2 bg-gray-900 border-l border-t border-gray-700 transform rotate-45" />
          </div>
        </div>
      )}
    </div>
  );
}
