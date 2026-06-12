'use client';

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';

interface RecordingShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  recordingId: string;
  recordingName: string;
}

export default function RecordingShareModal({
  isOpen,
  onClose,
  recordingId,
}: RecordingShareModalProps) {
  const [copied, setCopied] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const shareLink = `https://riverside.fm/dashboard/studios/${recordingId}`;

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, onClose]);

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
            className="fixed inset-0 z-40"
            onClick={onClose}
          />

          {/* Dropdown */}
          <motion.div
            ref={dropdownRef}
            initial={{ opacity: 0, scale: 0.95, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -10 }}
            className="absolute top-full left-0 mt-2 w-[500px] bg-cue-overlay backdrop-blur-xl border border-white/10 rounded-cue-lg shadow-cue-panel overflow-hidden z-50"
          >
            <div className="p-6">
              {/* Header with Close Button */}
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-xl font-medium tracking-tight text-cue-text">Share recording</h2>
                <button
                  onClick={onClose}
                  className="rounded-md p-1.5 text-cue-muted transition-colors hover:bg-white/5 hover:text-cue-text"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Description */}
              <p className="text-cue-muted text-sm mb-6">
                Share access to this recording. Anyone with the link can view and download the recording files and exported edits.
              </p>

              {/* Share Link */}
              <div className="flex items-center gap-3">
                <div className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/10 rounded-cue text-cue-muted text-sm truncate">
                  {shareLink}
                </div>
                <button
                  onClick={handleCopyLink}
                  className="rounded-full bg-cue-lime px-5 py-2.5 text-sm font-medium text-cue-bg hover:brightness-105 whitespace-nowrap"
                >
                  {copied ? 'Copied!' : 'Copy link'}
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
