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
      <div className="bg-[#0A0A0A] border border-[#FF6600] rounded-lg shadow-2xl max-w-md w-full mx-4 p-6">
        {/* Header */}
        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 bg-[#FF6600]/10 rounded-full flex items-center justify-center">
            <svg
              className="w-6 h-6 text-[#FF6600]"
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
            <h2 className="text-xl font-bold text-white">Rejoin Session?</h2>
            <p className="text-sm text-gray-400">You were previously in this session</p>
          </div>
        </div>

        {/* Session Info */}
        <div className="bg-[#0A0A0A] border border-gray-800 rounded-lg p-4 mb-6 space-y-2">
          {participant && (
            <>
              <div className="flex justify-between text-sm">
                <span className="text-gray-400">Your name:</span>
                <span className="text-white font-medium">{participant.name}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-400">Role:</span>
                <span className="text-white font-medium capitalize">{participant.role}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-400">Last status:</span>
                <span className={`font-medium ${
                  participant.status === 'connected' ? 'text-green-400' :
                  participant.status === 'disconnected' ? 'text-yellow-400' :
                  'text-gray-400'
                }`}>
                  {participant.status === 'connected' ? 'Connected' :
                   participant.status === 'disconnected' ? 'Disconnected' :
                   participant.status}
                </span>
              </div>
            </>
          )}

          {sessionState && (
            <div className="flex justify-between text-sm pt-2 border-t border-gray-800">
              <span className="text-gray-400">Session status:</span>
              <span className={`font-medium ${
                sessionState.status === 'active' ? 'text-green-400' :
                sessionState.status === 'waiting' ? 'text-yellow-400' :
                'text-gray-400'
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
          <div className="bg-red-500/10 border border-red-500/50 rounded-lg p-3 mb-4">
            <p className="text-sm text-red-300">{reason}</p>
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-3">
          <button
            onClick={handleRejoin}
            className="flex-1 bg-[#FF6600] hover:bg-[#FF6600]/90 text-white font-medium py-3 px-4 rounded-lg transition-colors"
          >
            Rejoin Session
          </button>
          <button
            onClick={handleCancel}
            className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-3 px-4 rounded-lg transition-colors"
          >
            Cancel
          </button>
        </div>

        {/* Help text */}
        <p className="text-xs text-gray-500 text-center mt-4">
          Your camera and microphone settings will be restored
        </p>
      </div>
    </div>
  );
}
