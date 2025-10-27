'use client';

import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';

interface PermissionModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function PermissionModal({ isOpen, onClose }: PermissionModalProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-opus-dark-800/95 backdrop-blur-2xl rounded-2xl shadow-2xl max-w-xl w-full overflow-hidden border border-white/20"
          >
            {/* Header */}
            <div className="p-6 border-b border-white/10">
              <h2 className="text-xl font-semibold text-white">Allow mic and cam access</h2>
            </div>

            {/* Content */}
            <div className="p-6 space-y-6">
              {/* Browser Permission Illustration */}
              <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-xl p-6 space-y-4">
                {/* Mock Browser Bar */}
                <div className="flex items-center gap-2 mb-4">
                  <div className="flex gap-1.5">
                    <div className="w-3 h-3 rounded-full bg-red-500" />
                    <div className="w-3 h-3 rounded-full bg-yellow-500" />
                    <div className="w-3 h-3 rounded-full bg-green-500" />
                  </div>
                </div>

                {/* Permission Dialog */}
                <div className="bg-gradient-to-br from-opus-purple-500/20 to-blue-500/20 backdrop-blur-xl rounded-xl p-5 border border-opus-purple-500/30">
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center flex-shrink-0 shadow-lg relative overflow-hidden">
                      <div className="absolute inset-0 bg-gradient-to-br from-white/20 to-transparent" />
                      <svg className="w-6 h-6 text-white relative z-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                      </svg>
                    </div>
                    <div className="flex-1 space-y-3">
                      <div className="text-sm font-bold gradient-text">Opus</div>
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between bg-white/10 backdrop-blur-xl rounded-lg p-3 border border-white/20">
                          <div className="flex items-center gap-2.5">
                            <svg className="w-4 h-4 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                            </svg>
                            <span className="text-sm text-gray-200 font-medium">Camera</span>
                          </div>
                          <div className="w-11 h-6 bg-opus-purple-500 rounded-full relative">
                            <div className="absolute right-0.5 top-0.5 w-5 h-5 bg-white rounded-full shadow-lg" />
                          </div>
                        </div>
                        <div className="flex items-center justify-between bg-white/10 backdrop-blur-xl rounded-lg p-3 border border-white/20">
                          <div className="flex items-center gap-2.5">
                            <svg className="w-4 h-4 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                            </svg>
                            <span className="text-sm text-gray-200 font-medium">Microphone</span>
                          </div>
                          <div className="w-11 h-6 bg-opus-purple-500 rounded-full relative">
                            <div className="absolute right-0.5 top-0.5 w-5 h-5 bg-white rounded-full shadow-lg" />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Instructions */}
              <div className="space-y-4">
                <div className="flex gap-4">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full bg-opus-purple-500/20 text-opus-purple-400 font-semibold text-sm flex-shrink-0">
                    1
                  </div>
                  <div className="flex-1">
                    <p className="text-white font-medium">
                      Click the{' '}
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-gray-700 mx-1">
                        <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z" />
                        </svg>
                      </span>
                      {' '}icon in your browser address bar
                    </p>
                  </div>
                </div>

                <div className="flex gap-4">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full bg-opus-purple-500/20 text-opus-purple-400 font-semibold text-sm flex-shrink-0">
                    2
                  </div>
                  <div className="flex-1">
                    <p className="text-white font-medium">
                      Grant permission to your mic and camera so Opus can record your session.
                    </p>
                  </div>
                </div>
              </div>

              {/* Browser-specific help */}
              <div className="bg-blue-500/10 backdrop-blur-xl border border-blue-500/30 rounded-lg p-4">
                <p className="text-sm text-blue-200">
                  <span className="font-semibold">Tip:</span> If you don't see the permission dialog, check your browser settings to ensure camera and microphone access is not blocked for this site.
                </p>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-white/10 flex justify-center gap-3">
              <button
                onClick={onClose}
                className="px-6 py-2.5 bg-opus-dark-700 hover:bg-opacity-dark-600 border border-white/20 text-white rounded-lg transition-colors font-medium"
              >
                Close
              </button>
              <button
                onClick={() => {
                  window.location.reload();
                }}
                className="px-6 py-2.5 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-lg transition-colors font-medium shadow-lg shadow-opus-purple-600/30"
              >
                Refresh Page
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
