'use client';

import { useState } from 'react';
import { Link as LinkIcon, Mail, Check, Copy } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';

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

type InviteRole = 'guest' | 'producer' | 'host';

const ROLES: InviteRole[] = ['guest', 'producer', 'host'];

interface InvitePeopleModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
}

export default function InvitePeopleModal({ isOpen, onClose, sessionId }: InvitePeopleModalProps) {
  const [selectedRole, setSelectedRole] = useState<InviteRole>('guest');
  const [copied, setCopied] = useState(false);

  const inviteLink =
    typeof window !== 'undefined'
      ? `${window.location.origin}/studio/${sessionId}?role=${selectedRole}`
      : '';

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — the field is selectable as a fallback */
    }
  };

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

          <div className="rounded-cue-lg border border-white/[0.06] bg-cue-raised p-3">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <input
                type="text"
                value={inviteLink}
                readOnly
                onFocus={(e) => e.currentTarget.select()}
                aria-label="Invite link"
                className="min-w-0 flex-1 bg-transparent font-mono text-xs text-cue-muted outline-none"
              />
              <div className="flex items-center gap-2">
                <label className="sr-only" htmlFor="invite-link-role">
                  Role for this link
                </label>
                <select
                  id="invite-link-role"
                  value={selectedRole}
                  onChange={(e) => setSelectedRole(e.target.value as InviteRole)}
                  className="cursor-pointer rounded-cue border border-white/[0.08] bg-cue-surface px-3 py-2 text-sm text-cue-text outline-none transition-colors focus:border-cue-lime/40"
                >
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {role.charAt(0).toUpperCase() + role.slice(1)}
                    </option>
                  ))}
                </select>
                <button
                  onClick={handleCopyLink}
                  className="flex items-center gap-2 rounded-cue bg-cue-lime px-4 py-2 text-sm font-semibold text-cue-ink transition-[filter] hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
          <p className="text-xs text-cue-faint">
            Anyone with this link joins as{' '}
            <span className="text-cue-muted">{selectedRole}</span>. Generate a new one to change the role.
          </p>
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
            Email invites aren’t built yet. Copy the link above and send it however you like —
            it works the same way.
          </p>
        </section>
      </div>
    </Modal>
  );
}
