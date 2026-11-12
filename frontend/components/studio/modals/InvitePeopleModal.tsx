'use client';

import { Modal } from '@/components/cue/Modal';
import { InviteLinks } from '@/components/studio/InviteLinks';

/**
 * Invite people: the two links and nothing else. The role comes from which
 * link you send. (An "Invite via email, not yet available" row was removed:
 * the studio shows no coming-soon controls.)
 */

interface InvitePeopleModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
}

export default function InvitePeopleModal({ isOpen, onClose, sessionId }: InvitePeopleModalProps) {
  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title="Invite people"
      description="Send a link. They join from the browser, no download."
      maxWidth="max-w-lg"
    >
      <InviteLinks sessionId={sessionId} />
    </Modal>
  );
}
