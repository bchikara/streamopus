'use client';

import { AlertTriangle } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';

/**
 * Destructive confirm — Linear/Stripe/GitHub pattern: state the exact blast
 * radius once, in plain language, and let the button carry the severity. The
 * previous version warned three times (header subtitle, body, and a separate
 * red "Permanent Action" box) in raw Tailwind reds; stacked warnings read as
 * anxiety rather than clarity, and users stop reading them.
 *
 * `role="alertdialog"` because this needs a decision, not a dismissal.
 */
interface EndSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  participantCount: number;
}

export default function EndSessionModal({
  isOpen,
  onClose,
  onConfirm,
  participantCount,
}: EndSessionModalProps) {
  const others = participantCount > 0;

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      role="alertdialog"
      title="End this session?"
      maxWidth="max-w-md"
      footer={
        <>
          <button
            onClick={onClose}
            className="rounded-cue border border-white/[0.08] px-4 py-2.5 text-sm font-medium text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
          >
            Keep recording
          </button>
          <button
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="rounded-cue bg-cue-danger px-4 py-2.5 text-sm font-semibold text-cue-ink transition-[filter] hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-danger/50"
          >
            End session
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-cue bg-cue-danger/15 text-cue-danger">
          <AlertTriangle size={17} />
        </span>
        <div className="min-w-0 space-y-2 text-sm leading-relaxed text-cue-muted">
          <p>
            {others ? (
              <>
                This disconnects{' '}
                <span className="font-medium text-cue-text">
                  {participantCount} other {participantCount === 1 ? 'person' : 'people'}
                </span>{' '}
                and stops any recording in progress.
              </>
            ) : (
              <>This closes the room and stops any recording in progress.</>
            )}
          </p>
          <p className="text-cue-faint">
            Footage already captured keeps uploading and stays in your library.
          </p>
        </div>
      </div>
    </Modal>
  );
}
