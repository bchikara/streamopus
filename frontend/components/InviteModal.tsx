'use client';

import { logger } from '@/lib/logger';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLanguage } from '@/contexts/LanguageContext';
import { useToast } from '@/contexts/ToastContext';
import { useAuth } from '@/contexts/auth';
import { useSession } from '@/contexts/SessionContext';
import { CustomDropdown, type StudioRole, type RoleOption } from '@/components/ui/CustomDropdown';

interface InviteModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function InviteModal({ isOpen, onClose }: InviteModalProps) {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const { user } = useAuth();
  const { sendInvite, loading } = useSession();

  const [email, setEmail] = useState('');
  const [linkRole, setLinkRole] = useState<StudioRole>('guest');
  const [emailRole, setEmailRole] = useState<StudioRole>('guest');

  // Generate studio link (you can customize this with actual studio ID)
  const studioLink = `${window.location.origin}/studio/${user?.email?.split('@')[0]}-studio`;

  // Role options with descriptions (Host removed - not available for invites)
  const roleOptions: RoleOption[] = [
    {
      value: 'guest',
      label: t.invite.guest,
      description: 'To join you for a recorded conversation.',
    },
    {
      value: 'audience',
      label: t.invite.audience,
      description: 'To watch your live stream and participate via the chat.',
    },
    {
      value: 'producer',
      label: t.invite.producer,
      description: 'To assist the host and tune settings, but not be recorded.',
    },
  ];

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(studioLink);
      showToast('success', t.invite.linkCopied);
    } catch (error) {
      showToast('error', 'Failed to copy link');
    }
  };

  const validateEmail = (email: string): boolean => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  };

  const handleSendInvite = async () => {
    if (!email.trim()) {
      showToast('error', t.invite.invalidEmail);
      return;
    }

    if (!validateEmail(email)) {
      showToast('error', t.invite.invalidEmail);
      return;
    }

    try {
      await sendInvite({
        email: email.trim(),
        sessionName: 'Studio Session',
        sessionDate: new Date().toISOString(),
        sessionTime: new Date().toLocaleTimeString(),
        inviterName: user?.name || 'A user',
      });

      showToast('success', t.invite.inviteSent);
      setEmail('');
    } catch (error) {
      logger.error('Invite error:', error);
      showToast('error', t.invite.inviteError);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleSendInvite();
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[100]"
          />

          {/* Modal */}
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ type: 'spring', duration: 0.5 }}
              className="glass-dark rounded-3xl border border-white/10 shadow-2xl w-full max-w-2xl my-auto overflow-visible"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between p-6 border-b border-white/10">
                <h2 className="text-3xl font-bold text-white">{t.invite.title}</h2>
                <button
                  onClick={onClose}
                  className="w-10 h-10 rounded-full hover:bg-white/10 transition-colors flex items-center justify-center text-gray-400 hover:text-white"
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* Content */}
              <div className="p-6 pb-8 space-y-8 overflow-visible">
                {/* Description */}
                <div>
                  <p className="text-gray-400">
                    {t.invite.description}{' '}
                    <a href="#" className="text-opus-purple-400 hover:underline">
                      {t.invite.aboutStudioRoles}
                    </a>
                  </p>
                </div>

                {/* Share Link Section */}
                <div className="overflow-visible">
                  <div className="flex items-center gap-2 mb-3">
                    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                    </svg>
                    <h3 className="text-xl font-bold text-white">{t.invite.shareLink}</h3>
                  </div>
                  <p className="text-sm text-gray-400 mb-4">{t.invite.shareLinkDesc}</p>

                  <div className="flex items-center gap-3 overflow-visible">
                    <div className="flex-1 flex items-center gap-2 p-3 bg-white/5 backdrop-blur-sm border border-white/10 rounded-xl overflow-visible">
                      <input
                        type="text"
                        value={studioLink}
                        readOnly
                        className="flex-1 bg-transparent text-white text-sm outline-none cursor-text"
                      />
                      <CustomDropdown
                        options={roleOptions}
                        value={linkRole}
                        onChange={setLinkRole}
                      />
                    </div>
                    <button
                      onClick={handleCopyLink}
                      className="btn-primary px-6 py-3 rounded-xl whitespace-nowrap"
                    >
                      {t.invite.copyLink}
                    </button>
                  </div>
                </div>

                {/* Divider */}
                <div className="relative">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-white/10"></div>
                  </div>
                  <div className="relative flex justify-center">
                    <span className="px-4 text-sm text-gray-400 bg-opus-dark-800">{t.invite.or}</span>
                  </div>
                </div>

                {/* Invite via Email Section */}
                <div className="overflow-visible">
                  <div className="flex items-center gap-2 mb-3">
                    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                    </svg>
                    <h3 className="text-xl font-bold text-white">{t.invite.inviteViaEmail}</h3>
                  </div>
                  <p className="text-sm text-gray-400 mb-4">{t.invite.emailDesc}</p>

                  <div className="flex items-center gap-3 overflow-visible">
                    <div className="flex-1 flex items-center gap-2 p-3 bg-white/5 backdrop-blur-sm border border-white/10 rounded-xl focus-within:ring-2 focus-within:ring-opus-purple-500/50 overflow-visible">
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        onKeyPress={handleKeyPress}
                        placeholder={t.invite.emailPlaceholder}
                        className="flex-1 bg-transparent text-white text-sm outline-none placeholder-gray-500"
                      />
                      <CustomDropdown
                        options={roleOptions}
                        value={emailRole}
                        onChange={setEmailRole}
                      />
                    </div>
                    <button
                      onClick={handleSendInvite}
                      disabled={loading || !email.trim()}
                      className="btn-primary px-6 py-3 rounded-xl whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {loading ? (
                        <span className="flex items-center gap-2">
                          <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          {t.invite.sendInvite}
                        </span>
                      ) : (
                        t.invite.sendInvite
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
