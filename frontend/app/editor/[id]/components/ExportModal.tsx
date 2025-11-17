'use client';

import React, { useState } from 'react';
import { X, Download } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  recordingName?: string;
  recording?: any;
  selectedTracks?: string[];
  onExport?: (format: string, quality: string) => void;
}

export default function ExportModal({
  isOpen,
  onClose,
  recordingName,
  recording,
  selectedTracks,
  onExport,
}: ExportModalProps) {
  const [format, setFormat] = useState('mp4');
  const [quality, setQuality] = useState('high');
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    if (!onExport) return;
    setIsExporting(true);
    try {
      await onExport(format, quality);
      setTimeout(() => {
        setIsExporting(false);
        onClose();
      }, 2000);
    } catch (error) {
      setIsExporting(false);
    }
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
            className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50"
          />

          {/* Modal */}
          <div className="fixed inset-0 flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="w-full max-w-md bg-gray-900 rounded-2xl border border-white/10 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
                <h2 className="text-xl font-semibold text-white">
                  Export Recording
                </h2>
                <button
                  onClick={onClose}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 transition-colors"
                >
                  <X className="w-5 h-5 text-white" />
                </button>
              </div>

              {/* Content */}
              <div className="p-6 space-y-6">
                {/* Recording Name */}
                <div>
                  <label className="text-sm text-gray-400 mb-2 block">
                    Recording
                  </label>
                  <div className="text-white font-medium">{recordingName}</div>
                </div>

                {/* Format */}
                <div>
                  <label className="text-sm text-gray-400 mb-2 block">
                    Format
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {['mp4', 'mov', 'webm'].map((fmt) => (
                      <button
                        key={fmt}
                        onClick={() => setFormat(fmt)}
                        className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                          format === fmt
                            ? 'bg-opus-purple-600 text-white'
                            : 'bg-gray-800 text-gray-300 hover:bg-gray-750'
                        }`}
                      >
                        {fmt.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quality */}
                <div>
                  <label className="text-sm text-gray-400 mb-2 block">
                    Quality
                  </label>
                  <div className="space-y-2">
                    {[
                      { value: 'low', label: 'Low (720p)' },
                      { value: 'medium', label: 'Medium (1080p)' },
                      { value: 'high', label: 'High (1080p)' },
                      { value: 'ultra', label: 'Ultra (4K)' },
                    ].map((q) => (
                      <button
                        key={q.value}
                        onClick={() => setQuality(q.value)}
                        className={`w-full px-4 py-2 rounded-lg text-sm font-medium text-left transition-colors ${
                          quality === q.value
                            ? 'bg-opus-purple-600 text-white'
                            : 'bg-gray-800 text-gray-300 hover:bg-gray-750'
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="px-6 py-4 border-t border-white/10 flex items-center justify-end gap-3">
                <button
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg text-white hover:bg-white/10 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleExport}
                  disabled={isExporting}
                  className="px-6 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-lg flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  <Download className="w-4 h-4" />
                  {isExporting ? 'Exporting...' : 'Export'}
                </button>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
