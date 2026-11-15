'use client';

import { Modal } from '@/components/cue/Modal';
import { InviteLinks } from '@/components/studio/InviteLinks';
import { InviteSheet } from '@/components/tape/invite/InviteSheet';
import { useSession } from '@/contexts/SessionContext';

/**
 * Invite people from the studio: the same panel as home and Bookings (email
 * with role, a ready message, the links, who was invited). A producer, who
 * does not own the session and so has no copy of it here, gets the two links.
 */

interface InvitePeopleModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
}

export default function InvitePeopleModal({ isOpen, onClose, sessionId }: InvitePeopleModalProps) {
  const { sessions } = useSession();
  const session = sessions.find((s) => s.id === sessionId);
  if (isOpen && session) return <InviteSheet session={session} onClose={onClose} />;
  return (
    <Modal open={isOpen} onClose={onClose} title="Invite people" description="Send a link. They join from the browser, no download." maxWidth="max-w-lg">
      <InviteLinks sessionId={sessionId} />
    </Modal>
  );
}
