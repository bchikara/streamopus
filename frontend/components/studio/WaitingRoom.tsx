'use client';

import { useEffect, useState } from 'react';
import { Clock, UserCheck } from 'lucide-react';

interface WaitingRoomProps {
  userName: string;
  sessionId: string;
  onApproved: () => void;
  sessionStarted?: boolean; // Whether the session has been started by host
  onTimeout?: () => void; // Callback when 10 minutes elapsed
}

export default function WaitingRoom({ userName, sessionId, onApproved, sessionStarted = false, onTimeout }: WaitingRoomProps) {
  const [dots, setDots] = useState('');
  const [timeElapsed, setTimeElapsed] = useState(0); // seconds

  // Animated dots effect
  useEffect(() => {
    const interval = setInterval(() => {
      setDots(prev => (prev.length >= 3 ? '' : prev + '.'));
    }, 500);
    return () => clearInterval(interval);
  }, []);

  // 10-minute timeout
  useEffect(() => {
    const startTime = Date.now();
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      setTimeElapsed(elapsed);

      // After 10 minutes (600 seconds), timeout
      if (elapsed >= 600) {
        console.log('⏱️ [WaitingRoom] 10-minute timeout reached');
        onTimeout?.();
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [onTimeout]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#0a0a0f] via-[#1a1d2e] to-[#0f0f14] flex items-center justify-center p-6">
      {/* Background Glow Effects */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-opus-purple-600/20 rounded-full filter blur-3xl animate-pulse-slow"></div>
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-opus-gold-500/10 rounded-full filter blur-3xl animate-pulse-slow"></div>
      </div>

      {/* Waiting Room Card */}
      <div className="relative z-10 max-w-md w-full">
        <div className="bg-white/5 backdrop-blur-xl rounded-2xl border border-white/10 shadow-2xl p-8">
          {/* Icon */}
          <div className="w-20 h-20 mx-auto mb-6 bg-opus-purple-600/20 rounded-full flex items-center justify-center border-2 border-opus-purple-600/40 relative">
            <Clock className="w-10 h-10 text-opus-purple-400 animate-pulse" />
            <div className="absolute inset-0 border-2 border-opus-purple-600/40 rounded-full animate-ping"></div>
          </div>

          {/* Title */}
          <h1 className="text-2xl font-bold text-white text-center mb-2">
            {sessionStarted ? 'Waiting for Host Approval' : 'Session Not Started'}
          </h1>

          {/* Subtitle with dots animation */}
          <p className="text-gray-400 text-center mb-6">
            {sessionStarted
              ? `Please wait while the host reviews your request${dots}`
              : `The host will let you in once they start the session${dots}`
            }
          </p>

          {/* User Info */}
          <div className="bg-white/5 rounded-xl p-4 mb-6 border border-white/10">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-opus-purple-600 rounded-full flex items-center justify-center">
                <span className="text-white font-bold text-lg">
                  {userName.charAt(0).toUpperCase()}
                </span>
              </div>
              <div>
                <p className="text-white font-medium">{userName}</p>
                <p className="text-gray-400 text-sm">Requesting to join</p>
              </div>
            </div>
          </div>

          {/* Status */}
          <div className="flex items-center justify-center gap-2 text-sm text-gray-400">
            <div className="w-2 h-2 bg-opus-purple-400 rounded-full animate-pulse"></div>
            <span>Connected to session</span>
          </div>

          {/* Info Box */}
          <div className="mt-6 p-4 bg-blue-500/10 border border-blue-500/20 rounded-lg">
            <div className="flex gap-3">
              <UserCheck className="w-5 h-5 text-blue-400 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-blue-300 text-sm font-medium mb-1">What happens next?</p>
                <p className="text-blue-200/70 text-xs">
                  {sessionStarted
                    ? "The host will see your join request and can accept or decline. You'll automatically enter the studio once approved."
                    : "You'll be notified when the host starts the session. They'll then review your request to join."
                  }
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Session ID (for debugging) */}
        <p className="text-center text-gray-600 text-xs mt-4">
          Session: {sessionId.slice(0, 8)}...
        </p>
      </div>
    </div>
  );
}
