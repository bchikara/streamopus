'use client';

import { logger } from '@/lib/logger';

import React, { useState, useRef, useEffect } from 'react';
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
  /** Pass an existing session id to open in EDIT mode (prefills the form;
   *  primary button becomes "Save", disabled until a field changes). Omit for
   *  CREATE mode (primary button is "Schedule"). */
  editSessionId?: string;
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
            <div className="px-4 pb-4 pt-1">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function CreateSessionModal({ isOpen, onClose, onSuccess, editSessionId }: CreateSessionModalProps) {
  const isEdit = !!editSessionId;
  const { t } = useLanguage();
  const { showToast } = useToast();
  useAuth();
  const { createSession, updateSession, sessions, projectIdForSession, setProjectIdForSession } = useSession();
  // Dirty tracking for edit mode — Save stays disabled until something changes.
  const [dirty, setDirty] = useState(false);
  const markDirty = () => { if (isEdit) setDirty(true); };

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

  // EDIT mode: prefill the form from the existing session (found in the list)
  // when the drawer opens, and clear the dirty flag so Save starts disabled.
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  useEffect(() => {
    if (!isOpen || !editSessionId) return;
    const s = sessions.find((x) => x.id === editSessionId);
    if (!s) return;
    setName(s.name || '');
    if (s.date) setDate(String(s.date).slice(0, 10));
    if (s.startTime) setStartTime(s.startTime);
    if (s.endTime) setEndTime(s.endTime);
    if (s.timezone) setTimezone(s.timezone);
    setDescription(s.description || '');
    setInvitees((s.invitees || []).map((i) => ({ email: i.email, role: i.role as StudioRole })));
    setShareToken(s.shareToken || null);
    setOpenSection({ schedule: true });
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefill once per open/session
  }, [isOpen, editSessionId, sessions]);

  const copyJoinLink = () => {
    if (!shareToken) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    navigator.clipboard.writeText(`${origin}/join/${shareToken}`);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  };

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
    const payload = {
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
    };

    setIsCreating(true);
    try {
      if (isEdit && editSessionId) {
        // EDIT: update the existing session in place.
        await updateSession(editSessionId, payload);
        showToast('success', 'Session updated');
        setDirty(false);
        onClose();
        if (onSuccess) onSuccess({});
      } else {
        const createdSession = await createSession(payload, projectIdForSession || undefined);
        const linkedProjectId = projectIdForSession || createdSession.projectId;
        showToast('success', 'Recording scheduled');
        resetForm();
        setProjectIdForSession(null);
        onClose();
        if (onSuccess) onSuccess({ projectId: linkedProjectId });
      }
    } catch (error) {
      logger.error('Session save error:', error);
      const detail = error instanceof Error ? error.message : '';
      showToast('error', detail ? `Failed to save session: ${detail}` : 'Failed to save session');
    } finally {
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
          {/* Backdrop — covers the full viewport; click to dismiss. */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9998]"
          />

          {/* Right-side drawer — used for BOTH create and edit. */}
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 320 }}
            className="fixed inset-y-0 right-0 z-[9999] flex w-full max-w-[480px] flex-col bg-cue-bg border-l border-white/[0.08] shadow-cue-panel"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer header */}
            <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
              <h2 className="font-display text-lg font-medium tracking-tight text-cue-text">
                {isEdit ? 'Edit session' : 'Schedule a session'}
              </h2>
              <button
                onClick={handleClose}
                aria-label="Close"
                className="rounded-cue p-2 text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            {/* Scrollable body */}
            <div className="flex-1 overflow-y-auto px-6 py-6">
              {/* Session Name — the only required field */}
              <div className="mb-6">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => { setName(e.target.value); markDirty(); }}
                  placeholder={defaultSessionName()}
                  autoFocus
                  className="w-full text-2xl font-display font-medium tracking-tight bg-transparent text-cue-text placeholder-cue-faint outline-none border-b-2 border-transparent hover:border-white/10 focus:border-cue-lime/55 pb-2 transition-colors"
                />
              </div>

              <div className="space-y-4 mb-2">
              {/* Schedule a time (optional) */}
              <Collapsible
                label="Schedule a time"
                hint="optional · defaults to now"
                open={!!openSection.schedule}
                onToggle={() => toggleSection('schedule')}
              >
              {/* Date and Time Grid — date column sized to its content (auto) so
                  "Jun 11, 2026" never wraps; time pills share the rest. */}
              {/* Drawer-friendly: every field is a fixed h-11 box so date, time,
                  and timezone line up with one consistent height + gap. */}
              <div className="space-y-2.5">
                {/* Date — full width */}
                <div ref={dateContainerRef} className="flex h-11 items-center gap-2.5 whitespace-nowrap px-3.5 bg-cue-raised rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20">
                  <svg className="w-[17px] h-[17px] text-cue-muted shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <DatePicker value={date} onChange={(v) => { setDate(v); markDirty(); }} onOpenChange={handleDateOpenChange} />
                </div>
                {/* Start – End times */}
                <div className="flex items-center gap-2.5">
                  <svg className="w-[17px] h-[17px] text-cue-muted shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <div ref={startTimeContainerRef} className="flex h-11 flex-1 items-center px-3.5 bg-cue-raised rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20">
                    <TimePicker value={startTime} onChange={(v) => { setStartTime(v); markDirty(); }} placeholder="Start" onOpenChange={handleStartTimeOpenChange} />
                  </div>
                  <span className="text-cue-faint">–</span>
                  <div ref={endTimeContainerRef} className="flex h-11 flex-1 items-center px-3.5 bg-cue-raised rounded-cue-lg border border-white/[0.08] relative z-0 data-[open=true]:z-20">
                    <TimePicker value={endTime} onChange={(v) => { setEndTime(v); markDirty(); }} placeholder="End" onOpenChange={handleEndTimeOpenChange} />
                  </div>
                </div>
                {/* Timezone — same h-11 box, same gap as the rows above */}
                <TimezoneDropdown value={timezone} onChange={(v) => { setTimezone(v); markDirty(); }} />
              </div>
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

                {/* Add new invitee — h-11 field + matching square add button so
                    the row lines up with the date/time/timezone fields. */}
                <div className="flex items-center gap-2">
                  <div ref={newInviteRoleContainerRef} className="flex h-11 flex-1 items-center gap-2 pl-3.5 pr-2 bg-cue-surface rounded-cue-lg border border-white/[0.08] focus-within:ring-2 focus-within:ring-cue-lime/30 focus-within:border-cue-lime/55 relative z-0 data-[open=true]:z-20">
                    <input
                      type="email"
                      value={newInviteEmail}
                      onChange={(e) => setNewInviteEmail(e.target.value)}
                      onKeyPress={(e) => e.key === 'Enter' && handleAddInvitee()}
                      placeholder="example@email.com"
                      className="flex-1 min-w-0 bg-transparent text-cue-text placeholder-cue-faint outline-none text-sm"
                    />
                    <div className="border-l border-white/10 pl-2 shrink-0">
                      <CustomDropdown
                        options={roleOptions}
                        value={newInviteRole}
                        onChange={setNewInviteRole}
                        onOpenChange={handleNewInviteRoleOpenChange}
                      />
                    </div>
                  </div>
                  <button
                    onClick={handleAddInvitee}
                    type="button"
                    aria-label="Add guest"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-cue-lg bg-cue-lime hover:brightness-105 transition-all text-cue-bg focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"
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
                  onChange={(e) => { setDescription(e.target.value); markDirty(); }}
                  placeholder="Description"
                  rows={3}
                  className="w-full px-3.5 py-3 bg-cue-raised border border-white/[0.08] rounded-cue-lg text-cue-text placeholder-cue-faint outline-none focus:ring-2 focus:ring-cue-lime/30 focus:border-cue-lime/55 transition-colors resize-none text-sm"
                />
              </div>

              {/* Advanced Options */}
              <div>
                <div className="space-y-4">
                  {/* Pre-recorded Content — when on, pick existing studio media
                      to play in the session (click a tile to select/highlight). */}
                  <div className="bg-cue-raised rounded-cue-lg border border-white/[0.08]">
                    <div className="flex items-center justify-between px-4 py-3.5">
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
                          onChange={(e) => { setPreRecordedContent(e.target.checked); markDirty(); }}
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
                          <div className="border-t border-white/[0.06] px-4 py-3.5">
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
                  <div className="px-4 py-3.5 bg-cue-raised rounded-cue-lg border border-white/[0.08]">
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
                          onChange={(e) => { setLiveStreamDestinations(e.target.checked); markDirty(); }}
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

              {/* Edit-only: shareable join link (Meet-style) + add to calendar */}
              {isEdit && (
                <div className="mt-4 space-y-3">
                  {shareToken && (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-cue-muted">Share join link</label>
                      <div className="flex items-center gap-2">
                        <div className="flex h-11 flex-1 items-center truncate rounded-cue-lg border border-white/[0.08] bg-cue-raised px-3.5 text-sm text-cue-muted">
                          {typeof window !== 'undefined' ? window.location.origin : ''}/join/{shareToken}
                        </div>
                        <button
                          type="button"
                          onClick={copyJoinLink}
                          className="h-11 shrink-0 rounded-cue-lg border border-white/15 px-4 text-sm font-medium text-cue-text transition-colors hover:bg-white/5"
                        >
                          {linkCopied ? 'Copied!' : 'Copy'}
                        </button>
                      </div>
                      <p className="mt-1.5 text-xs text-cue-faint">Anyone with this link can join — no account needed.</p>
                    </div>
                  )}
                  <a
                    href={`https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(name)}&dates=${`${date}T${startTime}:00`.replace(/[-:]/g, '')}/${`${date}T${endTime}:00`.replace(/[-:]/g, '')}&details=${encodeURIComponent(description)}&ctz=${timezone}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-sm text-cue-muted transition-colors hover:text-cue-lime"
                  >
                    <Info size={14} /> Add to Google Calendar
                  </a>
                </div>
              )}
            </div>

            {/* Fixed footer bar */}
            <div className="flex items-center justify-end gap-3 border-t border-white/[0.06] px-6 py-4">
              <button
                onClick={handleClose}
                className="rounded-full border border-white/15 px-6 py-2.5 text-sm font-medium text-cue-text hover:bg-white/5 transition-all"
              >
                Cancel
              </button>
              <button
                onClick={handleSubmit}
                disabled={isCreating || (isEdit && !dirty)}
                className="rounded-full bg-cue-lime px-6 py-2.5 text-sm font-medium text-cue-bg hover:brightness-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isCreating ? (
                  <span className="flex items-center gap-2">
                    <div className="w-4 h-4 border-2 border-cue-bg/30 border-t-cue-bg rounded-full animate-spin" />
                    {isEdit ? 'Saving…' : 'Scheduling…'}
                  </span>
                ) : (
                  isEdit ? 'Save' : 'Schedule'
                )}
              </button>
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
