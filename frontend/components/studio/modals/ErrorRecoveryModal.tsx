import React, { useState } from 'react';
import { AlertTriangle, ChevronDown, RefreshCw, ClipboardCopy, Check } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import { RecordingError, RecordingErrorHandler } from '@/lib/errors/RecordingErrorHandler';
import { logger } from '@/lib/logger';

/**
 * What went wrong with a recording and how to fix it, in the shared dialog
 * (focus trap, Esc, light tape look). Calm by design (owner rule: one clear
 * line, red only for a real failure): the title says what happened, then the
 * steps to fix it; technical detail stays folded away for support.
 */

interface ErrorRecoveryModalProps {
  isOpen: boolean;
  onClose: () => void;
  error: RecordingError;
  onRetry?: () => void;
}

export const ErrorRecoveryModal: React.FC<ErrorRecoveryModalProps> = ({ isOpen, onClose, error, onRetry }) => {
  const [details, setDetails] = useState(false);
  const [copied, setCopied] = useState(false);
  const canRetry = RecordingErrorHandler.canRetry(error) && Boolean(onRetry);
  const critical = error.severity === 'critical';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(error.technicalDetails || '');
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      logger.warn('Could not copy technical details to clipboard', err);
    }
  };

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      role="alertdialog"
      title={error.title}
      description={error.message}
      maxWidth="max-w-xl"
      footer={
        <>
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>{canRetry ? 'Not now' : 'Close'}</button>
          {canRetry && (
            <button type="button" onClick={() => { onRetry?.(); onClose(); }} className={BTN_PRIMARY}>
              <RefreshCw size={15} aria-hidden /> Try again
            </button>
          )}
        </>
      }
    >
      {critical && (
        <p className="mb-4 flex items-center gap-2 rounded-[12px] bg-[#FFF1EE] px-3 py-2 text-[14px] font-medium text-[#C42A14]">
          <AlertTriangle size={16} aria-hidden /> This stopped the recording on this computer.
        </p>
      )}
      {error.recoverySuggestions.length > 0 && (
        <section aria-label="How to fix this">
          <h3 className="mb-2 text-[15px] font-semibold text-black">How to fix this</h3>
          <ol className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black bg-white">
            {error.recoverySuggestions.map((s, i) => (
              <li key={i} className="flex items-start gap-3 px-4 py-3 text-[14px] leading-relaxed text-[#4A4E55]">
                <span className="mt-0.5 grid h-6 w-6 flex-shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000] text-[12px] font-bold text-black">{i + 1}</span>
                <span className="min-w-0">{s}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {error.technicalDetails && (
        <div className="mt-4">
          <button type="button" onClick={() => setDetails((d) => !d)} aria-expanded={details} className={`flex items-center gap-1.5 rounded-full text-[13px] font-medium text-[#4A4E55] hover:text-black ${FOCUS}`}>
            <ChevronDown size={15} aria-hidden className={`transition-transform ${details ? 'rotate-180' : ''}`} /> Details for support
          </button>
          {details && (
            <div className="mt-2 rounded-[12px] bg-[#F6F7F8] p-3">
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] text-[#4A4E55]">{error.technicalDetails}</pre>
              <button type="button" onClick={() => void copy()} className={`${BTN_SECONDARY} mt-2 !px-3 !py-1 !text-[13px]`}>
                {copied ? <Check size={14} aria-hidden /> : <ClipboardCopy size={14} aria-hidden />} {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
