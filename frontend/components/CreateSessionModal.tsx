'use client';

import { logger } from '@/lib/logger';

import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { useToast } from '@/contexts/ToastContext';
import { useAuth } from '@/contexts/auth';
import { useSession, defaultSessionName } from '@/contexts/SessionContext';
import { CustomDropdown, type StudioRole, type RoleOption } from '@/components/ui/CustomDropdown';
import { TimezoneDropdown } from '@/components/ui/TimezoneDropdown';
import { DatePicker } from '@/components/ui/DatePicker';
import { TimePicker } from '@/components/ui/TimePicker';

interface CreateSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Fired after a session is created. Receives the linked studio id (when the
   *  flow created/attached one) so callers can navigate into the new studio. */
  onSuccess?: (info?: { projectId?: string }) => void;
}

type SocialPlatform = 'facebook' | 'youtube' | 'linkedin' | 'twitch' | 'twitter';

interface PlatformConnectionModalProps {
  platform: SocialPlatform;
  isOpen: boolean;
  onClose: () => void;
  onConnect: () => void;
}


function PlatformConnectionModal({ platform, isOpen, onClose, onConnect }: PlatformConnectionModalProps) {
  const [isAgreed, setIsAgreed] = useState(false);

  const platformConfig: Record<SocialPlatform, {
    name: string;
    icon: React.ReactNode;
    options: Array<{ id: string; label: string; icon: string }>;
    description: string;
    requiresAgreement?: boolean;
  }> = {
    facebook: {
      name: 'Facebook',
      icon: (
        <div className="w-16 h-16 rounded-full bg-blue-600 flex items-center justify-center text-white text-2xl font-bold">
          f
        </div>
      ),
      options: [
        { id: 'profile', label: 'Facebook Profile', icon: '👤' },
        { id: 'page', label: 'Facebook Page', icon: '📄' }
      ],
      description: 'Choose what you want to connect'
    },
    youtube: {
      name: 'YouTube',
      icon: (
        <div className="w-16 h-16 rounded-full bg-red-600 flex items-center justify-center">
          <svg className="w-10 h-10 text-white" fill="currentColor" viewBox="0 0 24 24">
            <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
          </svg>
        </div>
      ),
      options: [],
      description: "Riverside's use and transfer of information from Google's API adheres to Google's API Services User Data Policy, including the Limited Use requirements.",
      requiresAgreement: true
    },
    linkedin: {
      name: 'LinkedIn',
      icon: (
        <div className="w-16 h-16 rounded-full bg-blue-700 flex items-center justify-center text-white text-2xl font-bold">
          in
        </div>
      ),
      options: [
        { id: 'profile', label: 'LinkedIn Profile', icon: '👤' },
        { id: 'page', label: 'LinkedIn Page', icon: '📄' }
      ],
      description: 'By connecting to LinkedIn, you give Riverside access to this account for 60 days to set up the streaming destination.'
    },
    twitch: {
      name: 'Twitch',
      icon: (
        <div className="w-16 h-16 rounded-full bg-purple-600 flex items-center justify-center">
          <svg className="w-10 h-10 text-white" fill="currentColor" viewBox="0 0 24 24">
            <path d="M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z"/>
          </svg>
        </div>
      ),
      options: [],
      description: 'Connect your Twitch account to stream live'
    },
    twitter: {
      name: 'Twitter',
      icon: (
        <div className="w-16 h-16 rounded-full bg-black flex items-center justify-center text-white text-3xl font-bold">
          𝕏
        </div>
      ),
      options: [],
      description: 'Connect your Twitter/X account to stream live'
    }
  };

  const config = platformConfig[platform];

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.2 }}
            className="bg-cue-surface rounded-cue-xl p-8 max-w-md w-full mx-4 border border-white/[0.08] shadow-cue-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={onClose}
              className="absolute top-4 right-4 text-cue-muted hover:text-cue-text transition-colors"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>

            <div className="flex flex-col items-center text-center mb-6">
              {config.icon}
              <h2 className="font-display text-2xl font-medium tracking-tight text-cue-text mt-4">
                Connect your {config.name} account
              </h2>
              <p className="text-cue-muted text-sm mt-2">
                {config.description}
              </p>
            </div>

            {config.options.length > 0 ? (
              <div className="space-y-3 mb-6">
                {config.options.map((option) => (
                  <button
                    key={option.id}
                    className="w-full px-6 py-4 bg-white/5 hover:bg-white/10 border border-white/10 rounded-cue text-cue-text text-left transition-all flex items-center gap-3"
                  >
                    <span className="text-2xl">{option.icon}</span>
                    <span className="font-medium">{option.label}</span>
                  </button>
                ))}
              </div>
            ) : config.requiresAgreement ? (
              <div className="mb-6">
                <label className="flex items-start gap-3 cursor-pointer group">
                  <div className="relative flex items-center justify-center mt-1">
                    <input
                      type="checkbox"
                      checked={isAgreed}
                      onChange={(e) => setIsAgreed(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-5 h-5 border-2 border-cue-lime rounded peer-checked:bg-cue-lime peer-checked:border-cue-lime transition-all flex items-center justify-center">
                      {isAgreed && (
                        <svg className="w-3 h-3 text-cue-bg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </div>
                  </div>
                  <span className="text-sm text-cue-muted group-hover:text-cue-text transition-colors">
                    I agree & understand it's required to stream to YouTube.
                  </span>
                </label>
              </div>
            ) : null}

            <div className="flex items-center gap-3">
              <button
                onClick={onClose}
                className="flex-1 rounded-full border border-white/15 px-6 py-3 text-sm font-medium text-cue-text hover:bg-white/5 transition-all"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  if (config.requiresAgreement && !isAgreed) return;
                  onConnect();
                  onClose();
                }}
                disabled={config.requiresAgreement && !isAgreed}
                className="flex-1 rounded-full bg-cue-lime px-6 py-3 text-sm font-medium text-cue-bg hover:brightness-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Continue
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** A disclosure row that reveals optional fields only when the user wants them. */
function Collapsible({
  label,
  hint,
  open,
  onToggle,
  children,
}: {
  label: string;
  hint?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-cue-lg border border-white/[0.08] bg-cue-surface overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-6 py-4 text-left transition-colors hover:bg-white/[0.03]"
      >
        <span className="flex items-center gap-2">
          <span className="text-sm font-medium text-cue-text">{label}</span>
          {hint && <span className="text-xs text-cue-faint">{hint}</span>}
        </span>
        <ChevronDown
          size={18}
          className={`text-cue-muted transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
          >
            <div className="px-6 pb-5 pt-1">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function CreateSessionModal({ isOpen, onClose, onSuccess }: CreateSessionModalProps) {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const router = useRouter();
  useAuth();
  const { createSession, createQuickSession, projectIdForSession, setProjectIdForSession } = useSession();

  // Which optional sections are expanded. Everything collapsed by default —
  // the only required input is the name.
  const [openSection, setOpenSection] = useState<Record<string, boolean>>({});
  const toggleSection = (key: string) =>
    setOpenSection((prev) => ({ ...prev, [key]: !prev[key] }));

  // Helper function to get default times
  const getDefaultTimes = () => {
    const now = new Date();
    const currentHour = now.getHours();
    const currentMinute = now.getMinutes();

    // Round to nearest 15 minutes
    const roundedMinute = Math.ceil(currentMinute / 15) * 15;
    const adjustedHour = roundedMinute === 60 ? currentHour + 1 : currentHour;
    const finalMinute = roundedMinute === 60 ? 0 : roundedMinute;

    const startHour = adjustedHour % 24;
    const endHour = (startHour + 1) % 24;

    const formatTime = (hour: number, minute: number) => {
      return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    };

    return {
      start: formatTime(startHour, finalMinute),
      end: formatTime(endHour, finalMinute)
    };
  };

  // Helper function to get today's date in YYYY-MM-DD format
  const getTodayDate = () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const defaultTimes = getDefaultTimes();

  // Track the dashboard sidebar's collapsed state (shared via localStorage by
  // DashboardShell) so the full-bleed schedule view offsets by the REAL sidebar
  // width — 60 (240px) open, 17 (68px) collapsed — and never crops it.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  useEffect(() => {
    const read = () => {
      try { setSidebarCollapsed(localStorage.getItem('cue:sidebar-collapsed') === '1'); } catch { /* ignore */ }
    };
    read();
    window.addEventListener('storage', read);
    window.addEventListener('cue:sidebar-toggle', read);
    return () => {
      window.removeEventListener('storage', read);
      window.removeEventListener('cue:sidebar-toggle', read);
    };
  }, []);

  const [name, setName] = useState('');
  const [date, setDate] = useState(getTodayDate());
  const [startTime, setStartTime] = useState(defaultTimes.start);
  const [endTime, setEndTime] = useState(defaultTimes.end);
  const [timezone, setTimezone] = useState('America/New_York');
  const [description, setDescription] = useState('');
  const [invitees, setInvitees] = useState<Array<{ email: string; role: StudioRole }>>([]);
  const [newInviteEmail, setNewInviteEmail] = useState('');
  const [newInviteRole, setNewInviteRole] = useState<StudioRole>('guest');
  const [preRecordedContent, setPreRecordedContent] = useState(false);
  const [audienceRegistration, setAudienceRegistration] = useState(false);
  const [liveStreamDestinations, setLiveStreamDestinations] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  // Refs for dropdown containers
  const dateContainerRef = useRef<HTMLDivElement>(null);
  const startTimeContainerRef = useRef<HTMLDivElement>(null);
  const endTimeContainerRef = useRef<HTMLDivElement>(null);
  const inviteeRoleRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const newInviteRoleContainerRef = useRef<HTMLDivElement>(null);

  // Social platform connection states
  const [connectedPlatforms, setConnectedPlatforms] = useState<Set<SocialPlatform>>(new Set());
  const [connectionModalPlatform, setConnectionModalPlatform] = useState<SocialPlatform | null>(null);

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
    if (newInviteRoleContainerRef.current) {
      if (isOpen) {
        newInviteRoleContainerRef.current.setAttribute('data-open', 'true');
      } else {
        newInviteRoleContainerRef.current.removeAttribute('data-open');
      }
    }
  };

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

  const socialPlatforms = [
    { id: 'facebook' as SocialPlatform, name: 'Facebook', color: 'bg-blue-600', icon: 'f' },
    { id: 'youtube' as SocialPlatform, name: 'YouTube', color: 'bg-red-600', icon: '▶' },
    { id: 'linkedin' as SocialPlatform, name: 'LinkedIn', color: 'bg-blue-700', icon: 'in' },
    { id: 'twitch' as SocialPlatform, name: 'Twitch', color: 'bg-purple-600', icon: 'T' },
    { id: 'twitter' as SocialPlatform, name: 'X', color: 'bg-black', icon: '𝕏' },
  ];

  const handlePlatformClick = (platform: SocialPlatform) => {
    if (connectedPlatforms.has(platform)) {
      const newConnected = new Set(connectedPlatforms);
      newConnected.delete(platform);
      setConnectedPlatforms(newConnected);
      showToast('success', `Disconnected from ${platform}`);
    } else {
      setConnectionModalPlatform(platform);
    }
  };

  const handlePlatformConnect = () => {
    if (connectionModalPlatform) {
      const newConnected = new Set(connectedPlatforms);
      newConnected.add(connectionModalPlatform);
      setConnectedPlatforms(newConnected);
      showToast('success', `Connected to ${connectionModalPlatform}`);
    }
  };

  const validateEmail = (email: string): boolean => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  };

  const getInitials = (email: string): string => {
    return email.charAt(0).toUpperCase();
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

    if (invitees.some(inv => inv.email.toLowerCase() === newInviteEmail.toLowerCase())) {
      showToast('error', 'This email has already been invited');
      return;
    }

    setInvitees([...invitees, { email: newInviteEmail.trim(), role: newInviteRole }]);
    setNewInviteEmail('');
    setNewInviteRole('guest');
    showToast('success', 'Invitee added');
  };

  const handleRemoveInvitee = (email: string) => {
    setInvitees(invitees.filter(inv => inv.email !== email));
    showToast('success', 'Invitee removed');
  };

  const handleUpdateInviteeRole = (email: string, newRole: StudioRole) => {
    setInvitees(invitees.map(inv =>
      inv.email === email ? { ...inv, role: newRole } : inv
    ));
  };

  const handleSubmit = async () => {
    // Prevent double submission
    if (isCreating) {
      return;
    }

    // Name is the only hard requirement; date/time always carry sane defaults.
    const finalName = name.trim() || defaultSessionName();

    setIsCreating(true);
    try {
      const createdSession = await createSession({
        name: finalName,
        date,
        startTime,
        endTime,
        timezone,
        description: description.trim(),
        invitees,
        preRecordedContent,
        audienceRegistration,
        liveStreamDestinations,
      }, projectIdForSession || undefined);

      const linkedProjectId = projectIdForSession || createdSession.projectId;
      showToast('success', 'Recording scheduled');
      resetForm();
      setProjectIdForSession(null); // Clear the projectId after successful creation
      onClose();
      if (onSuccess) onSuccess({ projectId: linkedProjectId });
    } catch (error) {
      logger.error('Session creation error:', error);
      const detail = error instanceof Error ? error.message : '';
      showToast('error', detail ? `Failed to create session: ${detail}` : 'Failed to create session');
    } finally {
      setIsCreating(false);
    }
  };

  // Skip scheduling entirely — create with current name (or default) + defaults
  // and jump straight into the studio.
  const handleRecordNow = async () => {
    if (isCreating) return;
    setIsCreating(true);
    try {
      const session = await createQuickSession(name, projectIdForSession || undefined);
      resetForm();
      setProjectIdForSession(null);
      onClose();
      router.push(`/studio/setup/${session.id}`);
    } catch (error) {
      logger.error('Quick session creation error:', error);
      showToast('error', 'Could not start recording');
      setIsCreating(false);
    }
  };

  const resetForm = () => {
    const defaultTimes = getDefaultTimes();
    setOpenSection({});
    setName('');
    setDate(getTodayDate());
    setStartTime(defaultTimes.start);
    setEndTime(defaultTimes.end);
    setTimezone('America/New_York');
    setDescription('');
    setInvitees([]);
    setNewInviteEmail('');
    setNewInviteRole('guest');
    setPreRecordedContent(false);
    setAudienceRegistration(false);
    setLiveStreamDestinations(false);
    setConnectedPlatforms(new Set());
  };

  // Reset form with default values when modal opens
  React.useEffect(() => {
    if (isOpen) {
      const defaultTimes = getDefaultTimes();
      setDate(getTodayDate());
      setStartTime(defaultTimes.start);
      setEndTime(defaultTimes.end);
    }
  }, [isOpen]);

  const handleClose = () => {
    resetForm();
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleClose}
            className={`fixed inset-y-0 right-0 left-0 bg-black/80 z-[9998] ${sidebarCollapsed ? 'lg:left-[68px]' : 'lg:left-60'}`}
          />

          <motion.div
            initial={{ opacity: 0, x: 50 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 50 }}
            transition={{ type: 'spring', duration: 0.4 }}
            className={`fixed inset-y-0 right-0 left-0 z-[9999] bg-cue-bg overflow-y-auto ${sidebarCollapsed ? 'lg:left-[68px]' : 'lg:left-60'}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="max-w-2xl mx-auto pt-32 pb-12 px-8">
              {/* Session Name — the only required field */}
              <div className="mb-3">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={defaultSessionName()}
                  autoFocus
                  className="w-full text-4xl font-display font-medium tracking-tight bg-transparent text-cue-text placeholder-cue-faint outline-none border-b-2 border-transparent hover:border-white/10 focus:border-cue-lime/55 pb-2 transition-colors"
                />
              </div>
              <p className="mb-8 text-sm text-cue-muted">
                Hit <span className="text-cue-text">Record now</span> to jump straight in — or add a time and guests below.
              </p>

              <div className="space-y-4 mb-10">
              {/* Schedule a time (optional) */}
              <Collapsible
                label="Schedule a time"
                hint="optional · defaults to now"
                open={!!openSection.schedule}
                onToggle={() => toggleSection('schedule')}
              >
              {/* Date and Time Grid */}
              <div className="grid grid-cols-1 md:grid-cols-[1fr,auto,1fr,auto,1fr] gap-4 mb-4 items-center">
                {/* Date */}
                <div ref={dateContainerRef} className="flex items-center gap-3 px-6 py-4 bg-cue-raised rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20">
                  <svg className="w-5 h-5 text-cue-muted shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <DatePicker value={date} onChange={setDate} onOpenChange={handleDateOpenChange} />
                </div>

                <svg className="w-4 h-4 text-cue-faint shrink-0 hidden md:block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>

                {/* Start Time */}
                <div ref={startTimeContainerRef} className="flex items-center gap-3 px-6 py-4 bg-cue-raised rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20">
                  <TimePicker value={startTime} onChange={setStartTime} placeholder="Start time" onOpenChange={handleStartTimeOpenChange} />
                </div>

                {/* Separator */}
                <span className="text-cue-muted text-center hidden md:block">-</span>

                {/* End Time */}
                <div ref={endTimeContainerRef} className="flex items-center gap-3 px-6 py-4 bg-cue-raised rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20">
                  <TimePicker value={endTime} onChange={setEndTime} placeholder="End time" onOpenChange={handleEndTimeOpenChange} />
                </div>
              </div>

              {/* Timezone */}
              <TimezoneDropdown value={timezone} onChange={setTimezone} />
              </Collapsible>

              {/* Invite guests (optional) */}
              <Collapsible
                label="Invite guests"
                hint={invitees.length > 0 ? `${invitees.length} invited` : 'optional'}
                open={!!openSection.invite}
                onToggle={() => toggleSection('invite')}
              >
                {/* List of invited people */}
                {invitees.length > 0 && (
                  <div className="space-y-2 mb-3">
                    {invitees.map((invitee, index) => (
                      <div
                        key={index}
                        ref={(el) => {
                          if (el) inviteeRoleRefs.current.set(invitee.email, el);
                        }}
                        className="flex items-center gap-3 p-3 bg-cue-surface rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20"
                      >
                        {/* Avatar */}
                        <div className="w-10 h-10 rounded-full bg-cue-lime flex items-center justify-center text-cue-bg font-bold shrink-0">
                          {getInitials(invitee.email)}
                        </div>

                        {/* Email */}
                        <span className="flex-1 text-cue-text text-sm truncate">{invitee.email}</span>

                        {/* Role Dropdown */}
                        <div className="relative">
                          <CustomDropdown
                            options={roleOptions}
                            value={invitee.role}
                            onChange={(newRole) => handleUpdateInviteeRole(invitee.email, newRole)}
                            onOpenChange={(isOpen) => handleInviteeRoleOpenChange(invitee.email, isOpen)}
                          />
                        </div>

                        {/* Remove Button */}
                        <button
                          onClick={() => handleRemoveInvitee(invitee.email)}
                          className="w-8 h-8 rounded-full hover:bg-white/10 transition-colors flex items-center justify-center text-cue-muted hover:text-cue-danger shrink-0"
                          type="button"
                        >
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Add new invitee */}
                <div ref={newInviteRoleContainerRef} className="flex items-center gap-2 p-3 bg-cue-surface rounded-cue-lg border border-white/[0.08] focus-within:ring-2 focus-within:ring-cue-lime/30 focus-within:border-cue-lime/55 relative z-0 data-[open=true]:z-20">
                  <input
                    type="email"
                    value={newInviteEmail}
                    onChange={(e) => setNewInviteEmail(e.target.value)}
                    onKeyPress={(e) => e.key === 'Enter' && handleAddInvitee()}
                    placeholder="example@email.com"
                    className="flex-1 bg-transparent text-cue-text placeholder-cue-faint outline-none text-sm"
                  />
                  <div className="border-l border-white/10 pl-3">
                    <CustomDropdown
                      options={roleOptions}
                      value={newInviteRole}
                      onChange={setNewInviteRole}
                      onOpenChange={handleNewInviteRoleOpenChange}
                    />
                  </div>
                  <button
                    onClick={handleAddInvitee}
                    type="button"
                    className="w-10 h-10 rounded-full bg-cue-lime hover:brightness-105 transition-all flex items-center justify-center text-cue-bg shrink-0"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                  </button>
                </div>
              </Collapsible>

              {/* Description, advanced & streaming (optional) */}
              <Collapsible
                label="Description, advanced & streaming"
                hint="optional"
                open={!!openSection.advanced}
                onToggle={() => toggleSection('advanced')}
              >
              {/* Description */}
              <div className="mb-6">
                <label className="block text-sm font-medium text-cue-muted mb-2">Description</label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Description"
                  rows={4}
                  className="w-full px-6 py-4 bg-cue-raised border border-white/[0.08] rounded-cue-lg text-cue-text placeholder-cue-faint outline-none focus:ring-2 focus:ring-cue-lime/30 focus:border-cue-lime/55 transition-colors resize-none"
                />
              </div>

              {/* Advanced Options */}
              <div>
                <div className="space-y-4">
                  {/* Pre-recorded Content */}
                  <div className="flex items-center justify-between px-6 py-4 bg-cue-raised rounded-cue-lg border border-white/[0.08]">
                    <div className="flex items-center gap-3">
                      <svg className="w-5 h-5 text-cue-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                      </svg>
                      <div>
                        <div className="text-cue-text font-medium flex items-center gap-2">
                          Pre-recorded content
                          <span className="px-2 py-0.5 bg-cue-lime/15 text-cue-lime text-xs font-semibold rounded">⚡</span>
                        </div>
                      </div>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={preRecordedContent}
                        onChange={(e) => setPreRecordedContent(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-white/10 rounded-full peer peer-checked:bg-cue-lime peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:bg-cue-bg"></div>
                    </label>
                  </div>

                  {/* Audience Registration */}
                  <div className="flex items-center justify-between px-6 py-4 bg-cue-raised rounded-cue-lg border border-white/[0.08]">
                    <div className="flex items-center gap-3">
                      <svg className="w-5 h-5 text-cue-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                      </svg>
                      <div>
                        <div className="text-cue-text font-medium flex items-center gap-2">
                          Audience registration
                          <span className="px-2 py-0.5 bg-cue-lime/15 text-cue-lime text-xs font-semibold rounded">⚡</span>
                        </div>
                      </div>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={audienceRegistration}
                        onChange={(e) => setAudienceRegistration(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-white/10 rounded-full peer peer-checked:bg-cue-lime peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:bg-cue-bg"></div>
                    </label>
                  </div>

                  {/* Live Stream Destinations */}
                  <div className="px-6 py-4 bg-cue-raised rounded-cue-lg border border-white/[0.08]">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <svg className="w-5 h-5 text-cue-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                        <div>
                          <div className="text-cue-text font-medium">Live stream destinations</div>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={liveStreamDestinations}
                          onChange={(e) => setLiveStreamDestinations(e.target.checked)}
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-white/10 rounded-full peer peer-checked:bg-cue-lime peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:bg-cue-bg"></div>
                      </label>
                    </div>

                    {/* Social Platform Buttons */}
                    <AnimatePresence>
                      {liveStreamDestinations && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.3 }}
                        >
                          <p className="text-sm text-cue-muted my-4">
                            Schedule and stream this event directly on your social platforms.
                          </p>
                          <div className="flex items-center gap-3 mb-3">
                            {socialPlatforms.map((platform) => {
                              const isConnected = connectedPlatforms.has(platform.id);
                              return (
                                <button
                                  key={platform.id}
                                  onClick={() => handlePlatformClick(platform.id)}
                                  className={`relative w-12 h-12 rounded-full ${platform.color} flex items-center justify-center text-white font-bold text-lg transition-all hover:scale-110 ${
                                    isConnected ? 'ring-2 ring-cue-success' : ''
                                  }`}
                                  title={platform.name}
                                >
                                  {platform.icon}
                                  {isConnected && (
                                    <div className="absolute -top-1 -right-1 w-5 h-5 bg-cue-success rounded-full flex items-center justify-center">
                                      <svg className="w-3 h-3 text-cue-bg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                      </svg>
                                    </div>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                          <p className="text-xs text-cue-faint">
                            More streaming destinations coming soon.
                          </p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>
              </Collapsible>
              </div>

              {/* Footer Buttons */}
              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center sm:justify-between gap-3">
                <button
                  onClick={handleClose}
                  className="rounded-full border border-white/15 px-8 py-3 text-sm font-medium text-cue-text hover:bg-white/5 transition-all"
                >
                  Cancel
                </button>
                <div className="flex items-center gap-3">
                  {/* Secondary: just save the scheduled session */}
                  <button
                    onClick={handleSubmit}
                    disabled={isCreating}
                    className="rounded-full border border-white/15 px-8 py-3 text-sm font-medium text-cue-text hover:bg-white/5 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Schedule
                  </button>
                  {/* Primary: skip the form and start recording immediately */}
                  <button
                    onClick={handleRecordNow}
                    disabled={isCreating}
                    className="rounded-full bg-cue-lime px-8 py-3 text-sm font-medium text-cue-bg hover:brightness-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isCreating ? (
                      <span className="flex items-center gap-2">
                        <div className="w-4 h-4 border-2 border-cue-bg/30 border-t-cue-bg rounded-full animate-spin" />
                        Starting…
                      </span>
                    ) : (
                      'Record now'
                    )}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>

          {/* Platform Connection Modal */}
          {connectionModalPlatform && (
            <PlatformConnectionModal
              platform={connectionModalPlatform}
              isOpen={!!connectionModalPlatform}
              onClose={() => setConnectionModalPlatform(null)}
              onConnect={handlePlatformConnect}
            />
          )}
        </>
      )}
    </AnimatePresence>
  );
}
