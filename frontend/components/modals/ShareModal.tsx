'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
}

export default function ShareModal({ isOpen, onClose, projectId }: ShareModalProps) {
  const [copied, setCopied] = useState(false);
  const shareLink = `https://riverside.fm/dashboard/studios/${projectId}`;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(shareLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50"
          />

          {/* Modal */}
          <div className="fixed inset-0 flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-cue-overlay rounded-cue-xl shadow-cue-panel p-8 max-w-lg w-full border border-white/10 relative"
            >
              {/* Close Button */}
              <button
                onClick={onClose}
                className="absolute top-6 right-6 p-2 text-cue-muted hover:text-cue-text hover:bg-white/10 rounded-lg transition-all"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>

              {/* Content */}
              <div>
                <h2 className="text-2xl font-bold text-cue-text mb-3">Share project</h2>
                <p className="text-cue-muted mb-6">
                  Share access to this project including all its items. Anyone with the link can view and download all project files.
                </p>

                {/* Share Link */}
                <div className="flex items-center gap-3">
                  <div className="flex-1 px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-cue-muted text-sm truncate">
                    {shareLink}
                  </div>
                  <button
                    onClick={handleCopyLink}
                    className="btn-primary px-6 py-3 rounded-xl font-semibold whitespace-nowrap"
                  >
                    {copied ? 'Copied!' : 'Copy link'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
