'use client';

import { useState } from 'react';
import { X, Link as LinkIcon, Mail } from 'lucide-react';

interface InvitePeopleModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
}

export default function InvitePeopleModal({ isOpen, onClose, sessionId }: InvitePeopleModalProps) {
  const [selectedRole, setSelectedRole] = useState<'guest' | 'producer' | 'host'>('guest');
  const [email, setEmail] = useState('');
  const [emailRole, setEmailRole] = useState<'guest' | 'producer' | 'host'>('guest');
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const inviteLink = `${window.location.origin}/studio/${sessionId}?role=${selectedRole}`;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(inviteLink);
    setCopied(true);

    // Revert back to "Copy link" after 2 seconds
    setTimeout(() => {
      setCopied(false);
    }, 2000);
  };

  const handleSendInvite = () => {
    
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40"
        onClick={onClose}
      />

      {/* Modal */}
      <div className="fixed inset-0 flex items-center justify-center z-50 p-4">
        <div className="bg-[#22253a] border border-white/10 rounded-3xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
          {/* Header */}
          <div className="flex items-center justify-between p-8 pb-6">
            <h2 className="text-3xl font-bold text-white">Invite people</h2>
            <button
              onClick={onClose}
              className="text-cue-muted hover:text-white transition-colors"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          {/* Content */}
          <div className="px-8 pb-8 space-y-8">
            {/* Subtitle */}
            <p className="text-cue-muted text-base">
              Invite people to join you for a recording session.{' '}
              <a href="#" className="text-[#8b5cf6] hover:text-[#a78bfa]">About studio roles</a>
            </p>

            {/* Share a link section */}
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <LinkIcon className="w-5 h-5 text-white" />
                <h3 className="text-xl font-semibold text-white">Share a link</h3>
              </div>
              <p className="text-cue-muted text-sm">
                Copy the link below and share with others.
              </p>

              <div className="bg-[#2a2d45] rounded-2xl p-4">
                <div className="flex items-center gap-3">
                  <input
                    type="text"
                    value={inviteLink}
                    readOnly
                    className="flex-1 bg-transparent text-cue-text text-sm outline-none font-mono"
                  />
                  <select
                    value={selectedRole}
                    onChange={(e) => setSelectedRole(e.target.value as 'guest' | 'producer' | 'host')}
                    className="bg-[#383b52] text-white text-sm px-4 py-2.5 rounded-lg border border-white/10 outline-none focus:border-cue-lime/40 transition-colors cursor-pointer"
                  >
                    <option value="guest">Guest</option>
                    <option value="producer">Producer</option>
                    <option value="host">Host</option>
                  </select>
                  <button
                    onClick={handleCopyLink}
                    className="px-8 py-2.5 bg-[#8b5cf6] hover:bg-[#7c3aed] text-white text-sm font-semibold rounded-xl transition-all whitespace-nowrap"
                  >
                    {copied ? 'Copied!' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>

            {/* Divider */}
            <div className="relative py-2">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-white/10"></div>
              </div>
              <div className="relative flex justify-center">
                <span className="px-4 bg-[#22253a] text-cue-faint text-sm">Or</span>
              </div>
            </div>

            {/* Invite via email section */}
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <Mail className="w-5 h-5 text-white" />
                <h3 className="text-xl font-semibold text-white">Invite via email</h3>
              </div>
              <p className="text-cue-muted text-sm">
                An email with instructions on how to join will be sent to all invitees.
              </p>

              <div className="bg-[#2a2d45] rounded-2xl p-4">
                <div className="flex items-center gap-3">
                  <input
                    type="email"
                    placeholder="example@email.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="flex-1 bg-[#383b52] text-white text-sm px-4 py-3 rounded-xl border border-white/10 outline-none focus:border-cue-lime/40 transition-colors placeholder:text-cue-faint"
                  />
                  <select
                    value={emailRole}
                    onChange={(e) => setEmailRole(e.target.value as 'guest' | 'producer' | 'host')}
                    className="bg-[#383b52] text-white text-sm px-4 py-2.5 rounded-lg border border-white/10 outline-none focus:border-cue-lime/40 transition-colors cursor-pointer"
                  >
                    <option value="guest">Guest</option>
                    <option value="producer">Producer</option>
                    <option value="host">Host</option>
                  </select>
                  <button
                    onClick={handleSendInvite}
                    className="px-8 py-2.5 bg-[#8b5cf6] hover:bg-[#7c3aed] text-white text-sm font-semibold rounded-xl transition-all whitespace-nowrap"
                  >
                    Send invite
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
