import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, AlertCircle, AlertTriangle, XCircle, ChevronDown, ChevronUp, RefreshCw, Lightbulb, ClipboardCopy, Check } from 'lucide-react';
import { RecordingError, RecordingErrorHandler } from '@/lib/errors/RecordingErrorHandler';
import { logger } from '@/lib/logger';

interface ErrorRecoveryModalProps {
  isOpen: boolean;
  onClose: () => void;
  error: RecordingError;
  onRetry?: () => void;
}

export const ErrorRecoveryModal: React.FC<ErrorRecoveryModalProps> = ({
  isOpen,
  onClose,
  error,
  onRetry,
}) => {
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const copyTechnicalDetails = async () => {
    try {
      await navigator.clipboard.writeText(error.technicalDetails || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      logger.warn('Could not copy technical details to clipboard', err);
    }
  };

  const style = RecordingErrorHandler.getSeverityStyle(error.severity);
  const canRetry = RecordingErrorHandler.canRetry(error);

  // Icon component based on severity
  const SeverityIcon = () => {
    switch (error.severity) {
      case 'warning':
        return <AlertTriangle className={`w-12 h-12 ${style.color}`} />;
      case 'critical':
        return <XCircle className={`w-12 h-12 ${style.color}`} />;
      default:
        return <AlertCircle className={`w-12 h-12 ${style.color}`} />;
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <div className="absolute inset-0 bg-cue-bg/80 backdrop-blur-md" onClick={onClose} />
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="error-recovery-title"
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.99 }}
            transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
            className="relative bg-cue-surface rounded-cue-xl shadow-cue-panel border border-white/[0.08] max-w-2xl w-full max-h-[90vh] overflow-y-auto"
          >
            {/* Header */}
            <div className={`sticky top-0 backdrop-blur-sm border-b border-white/[0.08] p-6 z-10 ${style.bgColor}`}>
              <div className="flex items-start gap-4">
                <div className="flex-shrink-0">
                  <SeverityIcon />
                </div>
                <div className="flex-1">
                  <h2
                    id="error-recovery-title"
                    className="font-display text-2xl font-medium tracking-tight text-cue-text mb-1"
                  >
                    {error.title}
                  </h2>
                  <p className="text-cue-muted">{error.message}</p>
                </div>
                <button
                  onClick={onClose}
                  aria-label="Close"
                  className="p-2 rounded-cue bg-cue-raised hover:bg-cue-raised/70 transition-colors flex-shrink-0"
                >
                  <X className="w-5 h-5 text-cue-muted" />
                </button>
              </div>
            </div>

            {/* Content */}
            <div className="p-6 space-y-6">
              {/* Recovery Suggestions */}
              <div>
                <h3 className="text-lg font-semibold text-cue-text mb-3 flex items-center gap-2">
                  <Lightbulb className="w-5 h-5 text-cue-lime" />
                  How to fix this
                </h3>
                <div className="space-y-2">
                  {error.recoverySuggestions.map((suggestion, index) => (
                    <div
                      key={index}
                      className="flex items-start gap-3 bg-cue-raised/50 rounded-cue p-4 border border-white/[0.06] hover:border-white/[0.08] transition-colors"
                    >
                      <div className="flex-shrink-0 w-6 h-6 rounded-full bg-cue-lime text-cue-bg flex items-center justify-center text-sm font-bold mt-0.5">
                        {index + 1}
                      </div>
                      <p className="text-cue-muted flex-1">{suggestion}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Technical Details (Expandable) */}
              {error.technicalDetails && (
                <div className="border border-white/[0.08] rounded-cue overflow-hidden">
                  <button
                    onClick={() => setShowTechnicalDetails(!showTechnicalDetails)}
                    className="w-full flex items-center justify-between p-4 bg-cue-raised/50 hover:bg-cue-raised/70 transition-colors"
                  >
                    <span className="text-sm font-medium text-cue-muted">
                      Technical Details (for support)
                    </span>
                    {showTechnicalDetails ? (
                      <ChevronUp className="w-4 h-4 text-cue-muted" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-cue-muted" />
                    )}
                  </button>
                  {showTechnicalDetails && (
                    <div className="p-4 bg-cue-bg/50 border-t border-white/[0.08]">
                      <pre className="text-xs text-cue-muted font-mono whitespace-pre-wrap break-words">
                        {error.technicalDetails}
                      </pre>
                      <button
                        onClick={copyTechnicalDetails}
                        className="mt-3 flex items-center gap-1.5 text-xs text-cue-lime transition-colors hover:text-cue-lime/80"
                      >
                        {copied ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
                        {copied ? 'Copied' : 'Copy to clipboard'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Severity Badge */}
              <div className="flex items-center gap-2">
                <div className={`px-3 py-1 rounded-full text-xs font-medium ${style.bgColor} ${style.color} border`}>
                  {error.severity.toUpperCase()}
                </div>
                {canRetry && (
                  <div className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-cue-success/15 text-cue-success border border-cue-success/30">
                    <Check className="h-3 w-3" />
                    CAN RETRY
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="sticky bottom-0 bg-cue-surface backdrop-blur-sm border-t border-white/[0.08] p-6">
              <div className="flex items-center gap-3">
                {canRetry && onRetry && (
                  <button
                    onClick={() => {
                      onRetry();
                      onClose();
                    }}
                    className="flex-1 px-6 py-3 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg font-semibold rounded-cue transition-colors flex items-center justify-center gap-2"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Try Again
                  </button>
                )}
                <button
                  onClick={onClose}
                  className={`${
                    canRetry && onRetry ? 'flex-1' : 'w-full'
                  } px-6 py-3 bg-cue-raised hover:bg-cue-raised/70 text-cue-text font-semibold rounded-cue transition-colors`}
                >
                  {canRetry && onRetry ? 'Cancel' : 'Close'}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
