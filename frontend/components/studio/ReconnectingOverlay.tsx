/**
 * ReconnectingOverlay - Full-screen overlay shown during reconnection
 * Provides feedback about reconnection progress
 */

'use client';

import { useEffect, useState } from 'react';
import { Loader2, WifiOff, AlertCircle } from 'lucide-react';

interface ReconnectingOverlayProps {
  isVisible: boolean;
  attempt: number;
  maxAttempts: number;
  reason?: string;
  onCancel?: () => void;
}

export default function ReconnectingOverlay({
  isVisible,
  attempt,
  maxAttempts,
  reason,
  onCancel,
}: ReconnectingOverlayProps) {
  const [dots, setDots] = useState('');

  // Animated dots
  useEffect(() => {
    if (!isVisible) return;

    const interval = setInterval(() => {
      setDots((prev) => (prev.length >= 3 ? '' : prev + '.'));
    }, 500);

    return () => clearInterval(interval);
  }, [isVisible]);

  if (!isVisible) return null;

  const progress = (attempt / maxAttempts) * 100;
  const isLastAttempt = attempt >= maxAttempts;

  return (
    <div className="fixed inset-0 bg-black/90 backdrop-blur-sm flex items-center justify-center z-[9999]">
      <div className="max-w-md w-full mx-4">
        {/* Card */}
        <div className="bg-cue-surface border border-white/[0.08] rounded-cue-xl p-8 shadow-cue-panel">
          {/* Icon */}
          <div className="flex justify-center mb-6">
            {isLastAttempt ? (
              <div className="w-20 h-20 rounded-full bg-cue-danger/20 border-2 border-cue-danger flex items-center justify-center">
                <AlertCircle className="w-10 h-10 text-cue-danger" />
              </div>
            ) : (
              <div className="w-20 h-20 rounded-full bg-cue-lime/15 border-2 border-cue-lime/25 flex items-center justify-center">
                <Loader2 className="w-10 h-10 text-cue-lime animate-spin" />
              </div>
            )}
          </div>

          {/* Title */}
          <h2 className="text-cue-text text-2xl font-bold text-center mb-2">
            {isLastAttempt ? 'Connection Failed' : `Reconnecting${dots}`}
          </h2>

          {/* Description */}
          <p className="text-cue-muted text-center mb-6">
            {isLastAttempt
              ? 'Unable to establish connection after multiple attempts'
              : 'Attempting to restore your connection...'}
          </p>

          {/* Progress bar */}
          <div className="mb-6">
            <div className="flex justify-between text-sm text-cue-muted mb-2">
              <span>
                Attempt {attempt} of {maxAttempts}
              </span>
              <span>{Math.round(progress)}%</span>
            </div>

            <div className="h-2 bg-cue-raised rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  isLastAttempt ? 'bg-red-500' : 'bg-cue-lime'
                }`}
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>

          {/* Reason (if provided) */}
          {reason && (
            <div className="mb-6 p-3 bg-cue-raised border border-white/[0.08] rounded-lg">
              <p className="text-xs text-cue-muted text-center">{reason}</p>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3">
            {isLastAttempt ? (
              <>
                <button
                  onClick={() => window.location.reload()}
                  className="flex-1 py-3 px-4 bg-cue-lime hover:brightness-105 text-cue-bg rounded-lg font-semibold transition-colors"
                >
                  Reload Page
                </button>
                {onCancel && (
                  <button
                    onClick={onCancel}
                    className="flex-1 py-3 px-4 bg-cue-raised hover:bg-white/10 text-white rounded-lg font-semibold transition-colors"
                  >
                    Cancel
                  </button>
                )}
              </>
            ) : (
              onCancel && (
                <button
                  onClick={onCancel}
                  className="w-full py-3 px-4 bg-cue-raised hover:bg-white/10 text-white rounded-lg font-semibold transition-colors"
                >
                  Cancel
                </button>
              )
            )}
          </div>

          {/* Tips */}
          {isLastAttempt && (
            <div className="mt-6 p-4 bg-cue-raised/50 rounded-lg">
              <h3 className="text-white text-sm font-semibold mb-2 flex items-center gap-2">
                <WifiOff className="w-4 h-4" />
                Troubleshooting Tips
              </h3>
              <ul className="space-y-1 text-xs text-cue-muted">
                <li>• Check your internet connection</li>
                <li>• Disable VPN if enabled</li>
                <li>• Clear browser cache and try again</li>
                <li>• Contact support if problem persists</li>
              </ul>
            </div>
          )}
        </div>

        {/* Status indicator */}
        <div className="mt-4 text-center">
          <p className="text-xs text-cue-faint">
            {isLastAttempt
              ? 'Connection could not be established'
              : 'Please wait while we restore your connection'}
          </p>
        </div>
      </div>
    </div>
  );
}
