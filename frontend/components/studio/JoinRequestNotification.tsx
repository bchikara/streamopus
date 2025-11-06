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
            className="bg-gradient-to-br from-opus-purple-600/90 to-opus-purple-700/90 backdrop-blur-xl border border-opus-purple-400/30 rounded-xl shadow-2xl overflow-hidden"
          >
            {/* Glow effect */}
            <div className="absolute inset-0 bg-gradient-to-r from-opus-purple-400/20 to-transparent animate-pulse pointer-events-none"></div>

            <div className="relative p-4">
              {/* Header */}
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
                  <UserPlus className="w-5 h-5 text-white" />
                </div>
                <div className="flex-1">
                  <p className="text-white font-semibold text-sm">Join Request</p>
                  <p className="text-white/70 text-xs">Someone wants to join</p>
                </div>
              </div>

              {/* User Info */}
              <div className="bg-white/10 rounded-lg p-3 mb-3">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 bg-gradient-to-br from-opus-gold-400 to-opus-gold-600 rounded-full flex items-center justify-center">
                    <span className="text-white font-bold text-lg">
                      {request.userName.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <div>
                    <p className="text-white font-medium">{request.userName}</p>
                    <p className="text-white/60 text-xs capitalize">{request.role}</p>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-2">
                <button
                  onClick={() => onReject(request.socketId)}
                  className="flex-1 px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-all flex items-center justify-center gap-2 font-medium text-sm group"
                >
                  <X className="w-4 h-4 group-hover:scale-110 transition-transform" />
                  Reject
                </button>
                <button
                  onClick={() => onApprove(request.socketId)}
                  className="flex-1 px-4 py-2.5 bg-white hover:bg-white/90 text-opus-purple-700 rounded-lg transition-all flex items-center justify-center gap-2 font-semibold text-sm shadow-lg group"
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
