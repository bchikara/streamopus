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
      <div className="bg-gradient-to-b from-gray-900 to-black rounded-2xl shadow-2xl border border-gray-800 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className={`sticky top-0 backdrop-blur-sm border-b border-gray-800 p-6 z-10 ${style.bgColor}`}>
          <div className="flex items-start gap-4">
            <div className="flex-shrink-0">
              <SeverityIcon />
            </div>
            <div className="flex-1">
              <h2 className="text-2xl font-bold text-white mb-1">{error.title}</h2>
              <p className="text-gray-300">{error.message}</p>
            </div>
            <button
              onClick={onClose}
              className="p-2 rounded-lg bg-gray-800 hover:bg-gray-700 transition-colors flex-shrink-0"
            >
              <X className="w-5 h-5 text-gray-400" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {/* Recovery Suggestions */}
          <div>
            <h3 className="text-lg font-semibold text-white mb-3 flex items-center gap-2">
              <span className="text-2xl">💡</span>
              How to Fix This
            </h3>
            <div className="space-y-2">
              {error.recoverySuggestions.map((suggestion, index) => (
                <div
                  key={index}
                  className="flex items-start gap-3 bg-gray-800/50 rounded-lg p-4 border border-gray-700/50 hover:border-gray-600/50 transition-colors"
                >
                  <div className="flex-shrink-0 w-6 h-6 rounded-full bg-[#FF6600] text-white flex items-center justify-center text-sm font-bold mt-0.5">
                    {index + 1}
                  </div>
                  <p className="text-gray-300 flex-1">{suggestion}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Technical Details (Expandable) */}
          {error.technicalDetails && (
            <div className="border border-gray-700 rounded-lg overflow-hidden">
              <button
                onClick={() => setShowTechnicalDetails(!showTechnicalDetails)}
                className="w-full flex items-center justify-between p-4 bg-gray-800/50 hover:bg-gray-800/70 transition-colors"
              >
                <span className="text-sm font-medium text-gray-400">
                  Technical Details (for support)
                </span>
                {showTechnicalDetails ? (
                  <ChevronUp className="w-4 h-4 text-gray-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                )}
              </button>
              {showTechnicalDetails && (
                <div className="p-4 bg-gray-900/50 border-t border-gray-700">
                  <pre className="text-xs text-gray-400 font-mono whitespace-pre-wrap break-words">
                    {error.technicalDetails}
                  </pre>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(error.technicalDetails || '');
                    }}
                    className="mt-3 text-xs text-[#FF6600] hover:text-[#FF6600]/80 transition-colors"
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
              <div className="px-3 py-1 rounded-full text-xs font-medium bg-green-900/20 text-green-500 border border-green-700/30">
                ✓ CAN RETRY
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="sticky bottom-0 bg-gradient-to-t from-gray-900 to-gray-900/95 backdrop-blur-sm border-t border-gray-800 p-6">
          <div className="flex items-center gap-3">
            {canRetry && onRetry && (
              <button
                onClick={() => {
                  onRetry();
                  onClose();
                }}
                className="flex-1 px-6 py-3 bg-[#FF6600] hover:bg-[#FF6600]/90 text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                <RefreshCw className="w-4 h-4" />
                Try Again
              </button>
            )}
            <button
              onClick={onClose}
              className={`${
                canRetry && onRetry ? 'flex-1' : 'w-full'
              } px-6 py-3 bg-gray-800 hover:bg-gray-700 text-white font-semibold rounded-lg transition-colors`}
            >
              {canRetry && onRetry ? 'Cancel' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
