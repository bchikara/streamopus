'use client';

import { logger } from '@/lib/logger';

import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@apollo/client/react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, Video, Info } from 'lucide-react';
import { GET_PROJECT } from '@/lib/graphql/projects';
import { API_BASE_URL } from '@/lib/api-config';
import { useLanguage } from '@/contexts/LanguageContext';
import { useToast } from '@/contexts/ToastContext';
import { useAuth } from '@/contexts/auth';
import { useSession, defaultSessionName } from '@/contexts/SessionContext';
import { CustomDropdown, type StudioRole, type RoleOption } from '@/components/ui/CustomDropdown';
import { TimezoneDropdown } from '@/components/ui/TimezoneDropdown';
import { DatePicker } from '@/components/ui/DatePicker';
import { TimePicker } from '@/components/ui/TimePicker';
import { BrandIcon, type BrandName } from '@/components/dark/BrandIcon';

interface CreateSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Fired after a session is created. Receives the linked studio id (when the
   *  flow created/attached one) so callers can navigate into the new studio. */
  onSuccess?: (info?: { projectId?: string }) => void;
}

type SocialPlatform = BrandName;

interface PlatformConnectionModalProps {
  platform: SocialPlatform;
  isOpen: boolean;
  onClose: () => void;
  onConnect: () => void;
}


function PlatformConnectionModal({ platform, isOpen, onClose, onConnect }: PlatformConnectionModalProps) {
  const [isAgreed, setIsAgreed] = useState(false);

  const platformConfig: Record<SocialPlatform, { name: string; description: string }> = {
    youtube: { name: 'YouTube', description: 'Connect your YouTube channel to stream this event live.' },
    tiktok: { name: 'TikTok', description: 'Connect your TikTok account to go live.' },
    instagram: { name: 'Instagram', description: 'Connect Instagram to stream to your followers.' },
    x: { name: 'X', description: 'Connect your X account to stream live.' },
    twitch: { name: 'Twitch', description: 'Connect your Twitch channel to stream live.' },
    linkedin: { name: 'LinkedIn', description: 'Connect LinkedIn to stream to your network.' },
    spotify: { name: 'Spotify', description: 'Connect Spotify.' },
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
              <span className="grid h-16 w-16 place-items-center rounded-full border border-white/[0.08] bg-cue-raised text-cue-text">
                <BrandIcon name={platform} size={28} brandColor />
              </span>
              <h2 className="font-display text-2xl font-medium tracking-tight text-cue-text mt-4">
                Connect your {config.name} account
              </h2>
              <p className="text-cue-muted text-sm mt-2">
                {config.description}
              </p>
            </div>

            <label className="mb-6 flex cursor-pointer items-start gap-3 group">
              <div className="relative mt-1 flex items-center justify-center">
                <input
                  type="checkbox"
                  checked={isAgreed}
                  onChange={(e) => setIsAgreed(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="flex h-5 w-5 items-center justify-center rounded border-2 border-cue-lime transition-all peer-checked:border-cue-lime peer-checked:bg-cue-lime">
                  {isAgreed && (
                    <svg className="h-3 w-3 text-cue-bg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </div>
              </div>
              <span className="text-sm text-cue-muted transition-colors group-hover:text-cue-text">
                I authorize streaming this event to my {config.name} account.
              </span>
            </label>

            <div className="flex items-center gap-3">
              <button
                onClick={onClose}
                className="flex-1 rounded-full border border-white/15 px-6 py-3 text-sm font-medium text-cue-text hover:bg-white/5 transition-all"
              >
                Cancel
              </button>
              <button
                onClick={() => { if (!isAgreed) return; onConnect(); onClose(); }}
                disabled={!isAgreed}
                className="flex-1 rounded-full bg-cue-lime px-6 py-3 text-sm font-medium text-cue-bg hover:brightness-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Connect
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
  // Clip during the height animation (so it slides cleanly), but allow overflow
  // once settled — otherwise dropdowns/pickers inside get cropped by the panel.
  const [settled, setSettled] = React.useState(false);
  return (
    <div className={`rounded-cue-lg border border-white/[0.08] bg-cue-surface ${settled ? '' : 'overflow-hidden'}`}>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-6 py-4 text-left transition-colors hover:bg-white/[0.03] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cue-lime/40"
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
      <AnimatePresence initial={false} onExitComplete={() => setSettled(false)}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
            onAnimationStart={() => setSettled(false)}
            onAnimationComplete={() => setSettled(true)}
            className={settled ? 'overflow-visible' : 'overflow-hidden'}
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
  const [liveStreamDestinations, setLiveStreamDestinations] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  // Pre-recorded media chosen to play in this session (ids of studio recordings).
  const [selectedMediaIds, setSelectedMediaIds] = useState<Set<string>>(new Set());
  // Connected destinations selected to auto-stream to (highlight = selected).
  const [selectedDestinations, setSelectedDestinations] = useState<Set<SocialPlatform>>(new Set());

  // Load this studio's recordings so pre-recorded content can pick from them.
  const studioId = projectIdForSession || undefined;
  const { data: studioData } = useQuery<{ project?: { recordings?: Array<{ id: string; name: string; duration?: number; thumbnail?: string; tracks?: Array<{ status?: string }> }> } }>(
    GET_PROJECT,
    { variables: { id: studioId }, skip: !studioId, fetchPolicy: 'cache-and-network' }
  );
  const studioRecordings = (studioData?.project?.recordings || []).filter(
    (r) => r.tracks?.some((t) => t.status === 'ready')
  );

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

  // Match the dashboard Overview's brand set + real glyphs (BrandIcon).
  const socialPlatforms: { id: SocialPlatform; name: string }[] = [
    { id: 'youtube', name: 'YouTube' },
    { id: 'tiktok', name: 'TikTok' },
    { id: 'instagram', name: 'Instagram' },
    { id: 'x', name: 'X' },
    { id: 'twitch', name: 'Twitch' },
    { id: 'linkedin', name: 'LinkedIn' },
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
      setConnectedPlatforms((prev) => new Set(prev).add(connectionModalPlatform));
      // Auto-select the freshly connected destination to stream to.
      setSelectedDestinations((prev) => new Set(prev).add(connectionModalPlatform));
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
        liveStreamDestinations,
        preRecordedMediaIds: preRecordedContent ? Array.from(selectedMediaIds) : [],
        streamDestinations: liveStreamDestinations ? Array.from(selectedDestinations) : [],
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
    setLiveStreamDestinations(false);
    setConnectedPlatforms(new Set());
    setSelectedMediaIds(new Set());
    setSelectedDestinations(new Set());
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
              {/* Date and Time Grid — date column sized to its content (auto) so
                  "Jun 11, 2026" never wraps; time pills share the rest. */}
              <div className="grid grid-cols-1 md:grid-cols-[auto,auto,1fr,auto,1fr] gap-3 mb-4 items-center">
                {/* Date */}
                <div ref={dateContainerRef} className="flex items-center gap-2.5 whitespace-nowrap px-4 py-3.5 bg-cue-raised rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20">
                  <svg className="w-[18px] h-[18px] text-cue-muted shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <DatePicker value={date} onChange={setDate} onOpenChange={handleDateOpenChange} />
                </div>

                {/* Clock separator (larger + more visible than before) */}
                <svg className="w-[18px] h-[18px] text-cue-muted shrink-0 hidden md:block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>

                {/* Start Time */}
                <div ref={startTimeContainerRef} className="flex items-center gap-3 px-4 py-3.5 bg-cue-raised rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20">
                  <TimePicker value={startTime} onChange={setStartTime} placeholder="Start time" onOpenChange={handleStartTimeOpenChange} />
                </div>

                {/* Separator */}
                <span className="text-cue-faint text-center hidden md:block">–</span>

                {/* End Time */}
                <div ref={endTimeContainerRef} className="flex items-center gap-3 px-4 py-3.5 bg-cue-raised rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20">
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
                  {/* Pre-recorded Content — when on, pick existing studio media
                      to play in the session (click a tile to select/highlight). */}
                  <div className="bg-cue-raised rounded-cue-lg border border-white/[0.08]">
                    <div className="flex items-center justify-between px-6 py-4">
                      <div className="flex items-center gap-3">
                        <Video size={20} className="text-cue-muted" strokeWidth={1.75} />
                        <div>
                          <div className="text-cue-text font-medium">Pre-recorded content</div>
                          <div className="text-xs text-cue-muted">Play existing media during the session</div>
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
                    <AnimatePresence>
                      {preRecordedContent && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.25 }}
                          className="overflow-hidden"
                        >
                          <div className="border-t border-white/[0.06] px-6 py-4">
                            {studioRecordings.length > 0 ? (
                              <div className="space-y-2">
                                {studioRecordings.map((r) => {
                                  const sel = selectedMediaIds.has(r.id);
                                  return (
                                    <button
                                      key={r.id}
                                      type="button"
                                      onClick={() => setSelectedMediaIds((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(r.id)) next.delete(r.id); else next.add(r.id);
                                        return next;
                                      })}
                                      className={`flex w-full items-center gap-3 rounded-cue border px-3 py-2.5 text-left transition-colors ${
                                        sel ? 'border-cue-lime/40 bg-cue-lime/10' : 'border-white/[0.08] bg-cue-surface hover:border-white/[0.16]'
                                      }`}
                                    >
                                      <span className="grid h-9 w-9 flex-none place-items-center overflow-hidden rounded bg-cue-raised text-cue-muted">
                                        {r.thumbnail ? (
                                          // eslint-disable-next-line @next/next/no-img-element
                                          <img src={r.thumbnail.startsWith('http') ? r.thumbnail : `${API_BASE_URL}${r.thumbnail}`} alt="" className="h-full w-full object-cover" />
                                        ) : (
                                          <Video size={15} strokeWidth={1.75} />
                                        )}
                                      </span>
                                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-cue-text">{r.name}</span>
                                      <span className={`grid h-5 w-5 flex-none place-items-center rounded-full border ${sel ? 'border-cue-lime bg-cue-lime text-cue-bg' : 'border-white/20'}`}>
                                        {sel && (
                                          <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                                        )}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="text-sm text-cue-muted">No media in this studio yet.</p>
                            )}
                            <p className="mt-3 flex items-start gap-2 text-xs text-cue-faint">
                              <Info size={13} className="mt-0.5 flex-none" />
                              Need other media? Upload it to this studio before starting the session.
                            </p>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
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
                            Pick the connected accounts to go live on — the session
                            will auto-stream to each. Tap a greyed-out platform to connect it.
                          </p>
                          <div className="flex flex-wrap items-center gap-2.5 mb-3">
                            {socialPlatforms.map((platform) => {
                              const isConnected = connectedPlatforms.has(platform.id);
                              const isSelected = selectedDestinations.has(platform.id);
                              return (
                                <button
                                  key={platform.id}
                                  type="button"
                                  onClick={() => {
                                    if (!isConnected) { handlePlatformClick(platform.id); return; }
                                    // Connected → toggle selection (highlight = will stream).
                                    setSelectedDestinations((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(platform.id)) next.delete(platform.id); else next.add(platform.id);
                                      return next;
                                    });
                                  }}
                                  title={isConnected ? `${platform.name} — ${isSelected ? 'streaming' : 'tap to stream'}` : `Connect ${platform.name}`}
                                  className={`relative flex items-center gap-2 rounded-cue border px-3 py-2 text-sm font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 ${
                                    !isConnected
                                      ? 'border-dashed border-white/12 bg-transparent text-cue-faint hover:border-cue-lime/30 hover:text-cue-muted'
                                      : isSelected
                                        ? 'border-cue-lime/50 bg-cue-lime/12 text-cue-lime'
                                        : 'border-white/[0.10] bg-cue-surface text-cue-muted hover:border-white/20'
                                  }`}
                                >
                                  <BrandIcon name={platform.id} size={16} brandColor={isConnected} />
                                  <span>{platform.name}</span>
                                  {isSelected && (
                                    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                                  )}
                                  {!isConnected && <span className="text-[11px]">Connect</span>}
                                </button>
                              );
                            })}
                          </div>
                          {connectedPlatforms.size === 0 && (
                            <p className="text-xs text-cue-faint">No platforms connected yet — tap one above to connect.</p>
                          )}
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
