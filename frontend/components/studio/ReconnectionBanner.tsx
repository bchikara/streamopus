'use client';

/**
 * Reconnection Banner
 *
 * Shows connection status and reconnection attempts like Zoom/Meet
 */

import { useConnectionMonitor } from '@/hooks/useSessionRejoin';

export function ReconnectionBanner() {
  const {
    isConnected,
    isReconnecting,
    reconnectAttempt,
    maxReconnectAttempts,
    connectionQuality,
  } = useConnectionMonitor();

  // Don't show anything if connected and quality is good
  if (isConnected && !isReconnecting && connectionQuality === 'good') {
    return null;
  }

  return (
    <div className="fixed top-0 left-0 right-0 z-50 pointer-events-none">
      {/* Reconnecting banner */}
      {isReconnecting && (
        <div className="bg-yellow-500 text-white px-4 py-2 text-center text-sm font-medium shadow-lg pointer-events-auto">
          <div className="flex items-center justify-center gap-2">
            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            <span>
              Reconnecting to session... (Attempt {reconnectAttempt}/{maxReconnectAttempts})
            </span>
          </div>
        </div>
      )}

      {/* Poor connection quality warning */}
      {!isReconnecting && connectionQuality === 'poor' && (
        <div className="bg-orange-500 text-white px-4 py-2 text-center text-sm font-medium shadow-lg pointer-events-auto">
          ⚠️ Poor connection quality detected
        </div>
      )}

      {/* Disconnected banner */}
      {!isConnected && !isReconnecting && (
        <div className="bg-red-500 text-white px-4 py-2 text-center text-sm font-medium shadow-lg pointer-events-auto">
          <div className="flex items-center justify-center gap-2">
            <span className="w-2 h-2 bg-white rounded-full animate-pulse" />
            <span>Disconnected from session</span>
          </div>
        </div>
      )}
    </div>
  );
}
