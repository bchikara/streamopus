import React, { useState } from 'react';
import { X, AlertCircle, AlertTriangle, XCircle, ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { RecordingError, RecordingErrorHandler } from '@/lib/errors/RecordingErrorHandler';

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

  if (!isOpen) return null;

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
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-cue-surface rounded-cue-xl shadow-cue-panel border border-white/[0.08] max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className={`sticky top-0 backdrop-blur-sm border-b border-white/[0.08] p-6 z-10 ${style.bgColor}`}>
          <div className="flex items-start gap-4">
            <div className="flex-shrink-0">
              <SeverityIcon />
            </div>
            <div className="flex-1">
              <h2 className="text-2xl font-bold text-cue-text mb-1">{error.title}</h2>
              <p className="text-cue-muted">{error.message}</p>
            </div>
            <button
              onClick={onClose}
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
              <span className="text-2xl">💡</span>
              How to Fix This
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
                    onClick={() => {
                      navigator.clipboard.writeText(error.technicalDetails || '');
                    }}
                    className="mt-3 text-xs text-cue-lime hover:text-cue-lime/80 transition-colors"
                  >
                    📋 Copy to clipboard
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
              <div className="px-3 py-1 rounded-full text-xs font-medium bg-cue-success/15 text-cue-success border border-cue-success/30">
                ✓ CAN RETRY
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
      </div>
    </div>
  );
};
