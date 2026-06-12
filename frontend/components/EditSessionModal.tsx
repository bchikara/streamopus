'use client';

import { logger } from '@/lib/logger';

import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLanguage } from '@/contexts/LanguageContext';
import { useToast } from '@/contexts/ToastContext';
import { useSession } from '@/contexts/SessionContext';
import { CustomDropdown, type StudioRole, type RoleOption } from '@/components/ui/CustomDropdown';
import { TimezoneDropdown } from '@/components/ui/TimezoneDropdown';
import { DatePicker } from '@/components/ui/DatePicker';
import { TimePicker } from '@/components/ui/TimePicker';

interface EditSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  sessionId: string;
}

interface Invitee {
  email: string;
  role: StudioRole;
}

export default function EditSessionModal({ isOpen, onClose, onSuccess, sessionId }: EditSessionModalProps) {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const { sessions, updateSession } = useSession();

  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [timezone, setTimezone] = useState('America/New_York');
  const [description, setDescription] = useState('');
  const [invitees, setInvitees] = useState<Invitee[]>([]);
  const [newInviteEmail, setNewInviteEmail] = useState('');
  const [newInviteRole, setNewInviteRole] = useState<StudioRole>('guest');
  const [preRecordedContent, setPreRecordedContent] = useState(false);
  const [audienceRegistration, setAudienceRegistration] = useState(false);
  const [liveStreamDestinations, setLiveStreamDestinations] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  // Refs for dropdown containers
  const dateContainerRef = useRef<HTMLDivElement>(null);
  const startTimeContainerRef = useRef<HTMLDivElement>(null);
  const endTimeContainerRef = useRef<HTMLDivElement>(null);
  const inviteeRoleRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const newInviteRoleRef = useRef<HTMLDivElement>(null);

  const roleOptions: RoleOption[] = [
    {
      value: 'guest',
      label: t.invite?.guest || 'Guest',
      description: 'To join you for a recorded conversation.',
    },
    {
      value: 'audience',
      label: t.invite?.audience || 'Audience',
      description: 'To watch your live stream and participate via the chat.',
    },
    {
      value: 'producer',
      label: t.invite?.producer || 'Producer',
      description: 'To assist the host and tune settings, but not be recorded.',
    },
  ];

  // Handlers for dropdown open state
  const handleDateOpenChange = (isOpen: boolean) => {
    if (dateContainerRef.current) {
      if (isOpen) {
        dateContainerRef.current.setAttribute('data-open', 'true');
      } else {
        dateContainerRef.current.removeAttribute('data-open');
      }
    }
  };

  const handleStartTimeOpenChange = (isOpen: boolean) => {
    if (startTimeContainerRef.current) {
      if (isOpen) {
        startTimeContainerRef.current.setAttribute('data-open', 'true');
      } else {
        startTimeContainerRef.current.removeAttribute('data-open');
      }
    }
  };

  const handleEndTimeOpenChange = (isOpen: boolean) => {
    if (endTimeContainerRef.current) {
      if (isOpen) {
        endTimeContainerRef.current.setAttribute('data-open', 'true');
      } else {
        endTimeContainerRef.current.removeAttribute('data-open');
      }
    }
  };

  const handleInviteeRoleOpenChange = (email: string, isOpen: boolean) => {
    const ref = inviteeRoleRefs.current.get(email);
    if (ref) {
      if (isOpen) {
        ref.setAttribute('data-open', 'true');
      } else {
        ref.removeAttribute('data-open');
      }
    }
  };

  const handleNewInviteRoleOpenChange = (isOpen: boolean) => {
    if (newInviteRoleRef.current) {
      if (isOpen) {
        newInviteRoleRef.current.setAttribute('data-open', 'true');
      } else {
        newInviteRoleRef.current.removeAttribute('data-open');
      }
    }
  };

  // Load session data when modal opens
  useEffect(() => {
    if (isOpen && sessionId) {
      const session = sessions.find(s => s.id === sessionId);
      if (session) {
        setName(session.name);
        // Convert ISO date to YYYY-MM-DD format for DatePicker
        const dateOnly = session.date.split('T')[0];
        setDate(dateOnly);
        setStartTime(session.startTime);
        setEndTime(session.endTime);
        setTimezone(session.timezone);
        setDescription(session.description || '');
        setInvitees(session.invitees || []);
        setPreRecordedContent(session.preRecordedContent);
        setAudienceRegistration(session.audienceRegistration);
        setLiveStreamDestinations(session.liveStreamDestinations);
      } else {
        showToast('error', 'Recording not found');
        onClose();
      }
    }
    // onClose/showToast intentionally omitted: they are only used in the not-found branch and including them would re-run this load effect on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, sessionId, sessions]);

  const validateEmail = (email: string): boolean => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  };

  const handleAddInvitee = () => {
    if (!newInviteEmail.trim()) {
      showToast('error', 'Please enter an email address');
      return;
    }

    if (!validateEmail(newInviteEmail)) {
      showToast('error', 'Please enter a valid email address');
      return;
    }

    // Check if email already exists
    if (invitees.some(inv => inv.email.toLowerCase() === newInviteEmail.toLowerCase())) {
      showToast('error', 'This email has already been invited');
      return;
    }

    setInvitees([...invitees, { email: newInviteEmail.trim(), role: newInviteRole }]);
    setNewInviteEmail('');
    setNewInviteRole('guest');
  };

  const handleRemoveInvitee = (email: string) => {
    setInvitees(invitees.filter(inv => inv.email !== email));
  };

  const handleUpdateInviteeRole = (email: string, newRole: StudioRole) => {
    setInvitees(invitees.map(inv =>
      inv.email === email ? { ...inv, role: newRole } : inv
    ));
  };

  const getInitials = (email: string) => {
    return email.charAt(0).toUpperCase();
  };

  const handleUpdateSession = async () => {
    // Prevent double submission
    if (isUpdating) {
      return;
    }

    if (!name.trim()) {
      showToast('error', 'Please enter a recording name');
      return;
    }

    if (!date) {
      showToast('error', 'Please select a date');
      return;
    }

    if (!startTime) {
      showToast('error', 'Please select a start time');
      return;
    }

    if (!endTime) {
      showToast('error', 'Please select an end time');
      return;
    }

    setIsUpdating(true);
    try {
      // Remove __typename from invitees to avoid GraphQL validation errors
      const cleanInvitees = invitees.map(({ email, role }) => ({ email, role }));

      await updateSession(sessionId, {
        name: name.trim(),
        date,
        startTime,
        endTime,
        timezone,
        description: description.trim(),
        invitees: cleanInvitees,
        preRecordedContent,
        audienceRegistration,
        liveStreamDestinations,
      });

      showToast('success', 'Recording updated');
      onClose();
      if (onSuccess) onSuccess();
    } catch (error) {
      logger.error('Session update error:', error);
      showToast('error', 'Failed to update recording');
    } finally {
      setIsUpdating(false);
    }
  };

  if (!isOpen) return null;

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
            className="fixed inset-0 bg-black/60 backdrop-blur-md z-[9998]"
          />

          {/* Modal */}
          <motion.div
            initial={{ opacity: 0, x: 100 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 100 }}
            transition={{ type: 'spring', damping: 25, stiffness: 300 }}
            className="fixed right-0 top-0 h-full w-full max-w-md backdrop-blur-2xl bg-cue-overlay border-l border-white/10 shadow-cue-panel z-[9999] overflow-y-auto"
          >
            {/* Glassy overlay */}
            <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />

            <div className="relative p-6">
                {/* Header */}
                <div className="flex items-center justify-between mb-6">
                  <h2 className="text-2xl font-bold text-cue-text">Edit recording</h2>
                  <button
                    onClick={onClose}
                    className="w-8 h-8 rounded-full hover:bg-white/10 transition-colors flex items-center justify-center text-cue-muted hover:text-cue-text"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>

                {/* Recording Name */}
                <div className="mb-6">
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Recording name*"
                    className="w-full text-2xl font-semibold bg-transparent text-cue-text placeholder-cue-faint outline-none border-b-2 border-transparent hover:border-white/15 focus:border-cue-lime/55 pb-2 transition-colors"
                  />
                </div>

                {/* Date */}
                <div className="mb-4">
                  <div ref={dateContainerRef} className="flex items-center gap-3 px-4 py-3 bg-white/5 backdrop-blur-sm rounded-xl border border-white/10 relative z-0 data-[open=true]:z-20">
                    <svg className="w-5 h-5 text-cue-muted shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    <DatePicker value={date} onChange={setDate} onOpenChange={handleDateOpenChange} />
                  </div>
                </div>

                {/* Time Range */}
                <div className="grid grid-cols-2 gap-3 mb-4">
                  <div ref={startTimeContainerRef} className="flex items-center gap-3 px-4 py-3 bg-white/5 backdrop-blur-sm rounded-xl border border-white/10 relative z-0 data-[open=true]:z-20">
                    <TimePicker value={startTime} onChange={setStartTime} placeholder="Start time" onOpenChange={handleStartTimeOpenChange} />
                  </div>
                  <div ref={endTimeContainerRef} className="flex items-center gap-3 px-4 py-3 bg-white/5 backdrop-blur-sm rounded-xl border border-white/10 relative z-0 data-[open=true]:z-20">
                    <TimePicker value={endTime} onChange={setEndTime} placeholder="End time" onOpenChange={handleEndTimeOpenChange} />
                  </div>
                </div>

                {/* Timezone */}
                <div className="mb-6">
                  <TimezoneDropdown value={timezone} onChange={setTimezone} />
                </div>

                {/* Invitees Section */}
                <div className="mb-6">
                  <div ref={newInviteRoleRef} className="flex items-center gap-2 mb-3 relative z-0 data-[open=true]:z-20">
                    <svg className="w-5 h-5 text-cue-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                    <span className="text-cue-muted text-sm">Invite people via email</span>
                    <CustomDropdown options={roleOptions} value={newInviteRole} onChange={setNewInviteRole} onOpenChange={handleNewInviteRoleOpenChange} />
                  </div>

                  {/* Existing Invitees */}
                  {invitees.length > 0 && (
                    <div className="mb-3 space-y-2">
                      <p className="text-xs text-cue-faint mb-2">An email with instructions on how to join will be sent to all invitees.</p>
                      {invitees.map((invitee, index) => (
                        <div
                          key={index}
                          ref={(el) => {
                            if (el) inviteeRoleRefs.current.set(invitee.email, el);
                          }}
                          className="flex items-center gap-3 p-3 bg-white/5 backdrop-blur-sm rounded-xl border border-white/10 relative z-0 data-[open=true]:z-20"
                        >
                          <div className="w-10 h-10 rounded-full bg-cue-lime flex items-center justify-center text-cue-bg font-bold shrink-0">
                            {getInitials(invitee.email)}
                          </div>
                          <span className="flex-1 text-cue-text text-sm truncate">{invitee.email}</span>
                          <div className="shrink-0">
                            <CustomDropdown
                              options={roleOptions}
                              value={invitee.role}
                              onChange={(newRole) => handleUpdateInviteeRole(invitee.email, newRole)}
                              onOpenChange={(isOpen) => handleInviteeRoleOpenChange(invitee.email, isOpen)}
                            />
                          </div>
                          <button
                            onClick={() => handleRemoveInvitee(invitee.email)}
                            className="text-red-400 hover:text-red-300 transition-colors shrink-0"
                          >
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add New Invitee */}
                  <div className="flex items-center gap-2">
                    <input
                      type="email"
                      value={newInviteEmail}
                      onChange={(e) => setNewInviteEmail(e.target.value)}
                      onKeyPress={(e) => e.key === 'Enter' && handleAddInvitee()}
                      placeholder="example@email.com"
                      className="flex-1 px-4 py-3 bg-white/5 backdrop-blur-sm rounded-xl border border-white/10 text-cue-text placeholder-cue-faint outline-none focus:border-cue-lime/55 transition-colors text-sm"
                    />
                    <button
                      onClick={handleAddInvitee}
                      className="w-10 h-10 rounded-full bg-cue-lime hover:bg-cue-lime flex items-center justify-center transition-colors shrink-0"
                    >
                      <svg className="w-5 h-5 text-cue-text" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                      </svg>
                    </button>
                  </div>
                </div>

                {/* Description */}
                <div className="mb-6">
                  <label className="block text-sm font-medium text-cue-muted mb-2">Description</label>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Description"
                    rows={4}
                    className="w-full px-4 py-3 bg-white/5 backdrop-blur-sm rounded-xl border border-white/10 text-cue-text placeholder-cue-faint outline-none focus:border-cue-lime/55 transition-colors resize-none text-sm"
                  />
                </div>

                {/* Advanced Options */}
                <div className="mb-8">
                  <h3 className="text-sm font-semibold text-cue-muted mb-4">Advanced</h3>

                  {/* Pre-recorded content */}
                  <div className="flex items-center justify-between py-3 border-b border-white/10">
                    <div className="flex items-center gap-3">
                      <svg className="w-5 h-5 text-cue-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                      </svg>
                      <div>
                        <span className="text-cue-text text-sm">Pre-recorded content</span>
                        <span className="ml-2 px-2 py-0.5 bg-green-500/20 text-green-400 text-xs rounded-full font-semibold">⚡</span>
                      </div>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={preRecordedContent}
                        onChange={(e) => setPreRecordedContent(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-white/10 backdrop-blur-sm rounded-full peer peer-checked:bg-cue-lime peer-checked:after:translate-x-full peer-checked:after:bg-cue-bg after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all"></div>
                    </label>
                  </div>

                  {/* Audience registration */}
                  <div className="flex items-center justify-between py-3 border-b border-white/10">
                    <div className="flex items-center gap-3">
                      <svg className="w-5 h-5 text-cue-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                      </svg>
                      <div>
                        <span className="text-cue-text text-sm">Audience registration</span>
                        <span className="ml-2 px-2 py-0.5 bg-green-500/20 text-green-400 text-xs rounded-full font-semibold">⚡</span>
                      </div>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={audienceRegistration}
                        onChange={(e) => setAudienceRegistration(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-white/10 backdrop-blur-sm rounded-full peer peer-checked:bg-cue-lime peer-checked:after:translate-x-full peer-checked:after:bg-cue-bg after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all"></div>
                    </label>
                  </div>

                  {/* Live stream destinations */}
                  <div className="flex items-center justify-between py-3">
                    <div className="flex items-center gap-3">
                      <svg className="w-5 h-5 text-cue-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                      </svg>
                      <span className="text-cue-text text-sm">Live stream destinations</span>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={liveStreamDestinations}
                        onChange={(e) => setLiveStreamDestinations(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-white/10 backdrop-blur-sm rounded-full peer peer-checked:bg-cue-lime peer-checked:after:translate-x-full peer-checked:after:bg-cue-bg after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all"></div>
                    </label>
                  </div>
                </div>

                {/* Footer Buttons */}
                <div className="flex items-center gap-3">
                  <button
                    onClick={onClose}
                    className="flex-1 px-6 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-cue-text font-semibold transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleUpdateSession}
                    disabled={isUpdating}
                    className="flex-1 px-6 py-3 rounded-xl bg-gradient-to-r from-cue-lime to-purple-700 text-cue-text font-semibold hover:from-cue-lime hover:to-purple-600 transition-all shadow-lg disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isUpdating ? 'Updating...' : 'Update recording'}
                  </button>
                </div>
              </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
