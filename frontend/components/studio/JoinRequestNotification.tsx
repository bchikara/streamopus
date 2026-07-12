'use client';

import { UserPlus, Check, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface JoinRequest {
  socketId: string;
  userId: string;
  userName: string;
  role: string;
}

interface JoinRequestNotificationProps {
  requests: JoinRequest[];
  onApprove: (socketId: string) => void;
  onReject: (socketId: string) => void;
}

export default function JoinRequestNotification({
  requests,
  onApprove,
  onReject,
}: JoinRequestNotificationProps) {
  if (requests.length === 0) return null;

  return (
    <div className="fixed top-24 right-6 z-50 space-y-3 max-w-sm">
      <AnimatePresence>
        {requests.map((request) => (
          <motion.div
            key={request.socketId}
            initial={{ opacity: 0, x: 100, scale: 0.8 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 100, scale: 0.8 }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            className="bg-cue-surface backdrop-blur-xl border border-cue-lime/25 rounded-cue-lg shadow-cue-panel overflow-hidden"
          >
            {/* Glow effect */}
            <div className="absolute inset-0 bg-gradient-to-r from-cue-lime/15 to-transparent animate-pulse pointer-events-none"></div>

            <div className="relative p-4">
              {/* Header */}
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 bg-cue-lime/15 rounded-full flex items-center justify-center">
                  <UserPlus className="w-5 h-5 text-cue-lime" />
                </div>
                <div className="flex-1">
                  <p className="text-cue-text font-semibold text-sm">Join Request</p>
                  <p className="text-cue-muted text-xs">Someone wants to join</p>
                </div>
              </div>

              {/* User Info */}
              <div className="bg-cue-raised rounded-cue p-3 mb-3">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 bg-cue-lime rounded-full flex items-center justify-center">
                    <span className="text-cue-bg font-bold text-lg">
                      {request.userName.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <div>
                    <p className="text-cue-text font-medium">{request.userName}</p>
                    <p className="text-cue-muted text-xs capitalize">{request.role}</p>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-2">
                <button
                  onClick={() => onReject(request.socketId)}
                  className="flex-1 px-4 py-2.5 bg-cue-raised hover:bg-white/[0.08] text-cue-text rounded-cue transition-all flex items-center justify-center gap-2 font-medium text-sm group"
                >
                  <X className="w-4 h-4 group-hover:scale-110 transition-transform" />
                  Reject
                </button>
                <button
                  onClick={() => onApprove(request.socketId)}
                  className="flex-1 px-4 py-2.5 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg rounded-cue transition-all flex items-center justify-center gap-2 font-semibold text-sm shadow-cue-card group"
                >
                  <Check className="w-4 h-4 group-hover:scale-110 transition-transform" />
                  Accept
                </button>
              </div>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
