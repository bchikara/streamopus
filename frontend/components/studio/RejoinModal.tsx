'use client';

/**
 * Rejoin Modal
 *
 * Shows when user can rejoin a session (after page reload or disconnect)
 * Like Zoom/Meet rejoin experience
 */

import { useEffect, useState } from 'react';
import { useSessionRejoin } from '@/hooks/useSessionRejoin';

interface RejoinModalProps {
  sessionId: string;
  userId: string;
  onRejoin?: () => void;
  onCancel?: () => void;
}

export function RejoinModal({ sessionId, userId, onRejoin, onCancel }: RejoinModalProps) {
  const {
    isLoading,
    canRejoin,
    reason,
    sessionState,
    participant,
    rejoin,
  } = useSessionRejoin(sessionId, userId);

  const [show, setShow] = useState(false);

  useEffect(() => {
    // Show modal if user can rejoin
    if (!isLoading && canRejoin) {
      setShow(true);
    }
  }, [isLoading, canRejoin]);

  const handleRejoin = () => {
    setShow(false);
    if (onRejoin) {
      onRejoin();
    } else {
      rejoin();
    }
  };

  const handleCancel = () => {
    setShow(false);
    if (onCancel) {
      onCancel();
    }
  };

  if (!show || !canRejoin) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="bg-cue-overlay border border-cue-lime/25 rounded-cue shadow-cue-panel max-w-md w-full mx-4 p-6">
        {/* Header */}
        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 bg-cue-lime/15 rounded-full flex items-center justify-center">
            <svg
              className="w-6 h-6 text-cue-lime"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
          </div>
          <div>
            <h2 className="text-xl font-bold text-cue-text">Rejoin Session?</h2>
            <p className="text-sm text-cue-muted">You were previously in this session</p>
          </div>
        </div>

        {/* Session Info */}
        <div className="bg-cue-raised border border-white/[0.08] rounded-cue p-4 mb-6 space-y-2">
          {participant && (
            <>
              <div className="flex justify-between text-sm">
                <span className="text-cue-muted">Your name:</span>
                <span className="text-cue-text font-medium">{participant.name}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-cue-muted">Role:</span>
                <span className="text-cue-text font-medium capitalize">{participant.role}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-cue-muted">Last status:</span>
                <span className={`font-medium ${
                  participant.status === 'connected' ? 'text-cue-success' :
                  participant.status === 'disconnected' ? 'text-cue-warn' :
                  'text-cue-muted'
                }`}>
                  {participant.status === 'connected' ? 'Connected' :
                   participant.status === 'disconnected' ? 'Disconnected' :
                   participant.status}
                </span>
              </div>
            </>
          )}

          {sessionState && (
            <div className="flex justify-between text-sm pt-2 border-t border-white/[0.06]">
              <span className="text-cue-muted">Session status:</span>
              <span className={`font-medium ${
                sessionState.status === 'active' ? 'text-cue-success' :
                sessionState.status === 'waiting' ? 'text-cue-warn' :
                'text-cue-muted'
              }`}>
                {sessionState.status === 'active' ? '🟢 Active' :
                 sessionState.status === 'waiting' ? '🟡 Waiting' :
                 sessionState.status}
              </span>
            </div>
          )}
        </div>

        {/* Reason (if cannot rejoin) */}
        {reason && (
          <div className="bg-cue-danger/10 border border-cue-danger/50 rounded-cue p-3 mb-4">
            <p className="text-sm text-cue-danger">{reason}</p>
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-3">
          <button
            onClick={handleRejoin}
            className="flex-1 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg font-medium py-3 px-4 rounded-cue transition-colors"
          >
            Rejoin Session
          </button>
          <button
            onClick={handleCancel}
            className="flex-1 bg-cue-raised hover:bg-cue-raised/70 text-cue-text font-medium py-3 px-4 rounded-cue transition-colors"
          >
            Cancel
          </button>
        </div>

        {/* Help text */}
        <p className="text-xs text-cue-faint text-center mt-4">
          Your camera and microphone settings will be restored
        </p>
      </div>
    </div>
  );
}
