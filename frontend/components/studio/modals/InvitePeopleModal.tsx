'use client';

import { Link as LinkIcon, Mail } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { InviteLinks } from '@/components/studio/InviteLinks';

/**
 * Invite people to the session.
 *
 * Was entirely off-system: ten raw hex colors (including #8b5cf6 purple from
 * the abandoned theme as the primary button), rounded-2xl/3xl outside the cue
 * radius scale, and text-white instead of text-cue-text. Now on tokens.
 *
 * The email path is honest about not being built — `handleSendInvite` was an
 * empty function, so the button looked functional and silently did nothing.
 * A control that lies is the same trust problem as fake data (P0-1b).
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
      description="Share a link to bring guests or a producer into this session."
      maxWidth="max-w-2xl"
    >
      <div className="space-y-6">
        <section className="space-y-3">
          <div className="flex items-center gap-2.5">
            <LinkIcon className="h-4 w-4 text-cue-lime" />
            <h3 className="text-sm font-medium text-cue-text">Share a link</h3>
          </div>

          <InviteLinks sessionId={sessionId} />
        </section>

        <section className="space-y-3 border-t border-white/[0.06] pt-6">
          <div className="flex items-center gap-2.5">
            <Mail className="h-4 w-4 text-cue-faint" />
            <h3 className="text-sm font-medium text-cue-muted">Invite via email</h3>
            <span className="rounded-full border border-white/[0.08] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-cue-faint">
              Not yet available
            </span>
          </div>
          <p className="text-xs leading-relaxed text-cue-faint">
            Email invites aren’t built yet. Copy a link above and send it however you like;
            it works the same way.
          </p>
        </section>
      </div>
    </Modal>
  );
}
