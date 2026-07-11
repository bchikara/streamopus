'use client';

import { logger } from '@/lib/logger';

import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/navigation';
import {
  Plus, MoreVertical, Pencil, FolderOpen,
  CalendarPlus, Trash2, CalendarRange, Link2,
} from 'lucide-react';
import { DashboardShell, Button, Badge } from '@/components/cue';
import CreateSessionModal from '@/components/CreateSessionModal';
import { useToast } from '@/contexts/ToastContext';
import { useSession } from '@/contexts/SessionContext';

interface Session {
  id: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  description?: string;
  invitees: Array<{
    email: string;
    role: string;
  }>;
  preRecordedContent: boolean;
  audienceRegistration: boolean;
  liveStreamDestinations: boolean;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  projectId?: string;
  shareToken?: string;
}

const STATUS_TONE: Record<Session['status'], 'info' | 'danger' | 'success' | 'neutral'> = {
  scheduled: 'info',
  live: 'danger',
  completed: 'success',
  cancelled: 'neutral',
};

export default function SchedulePage() {
  const router = useRouter();
  const { showToast } = useToast();
  const { sessions, loading, error, deleteSession, refetchSessions } = useSession();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Handle errors (errorLink handles auth errors automatically)
  useEffect(() => {
    if (error) {
      logger.error('Sessions fetch error:', error);
      // Don't show error for auth issues - errorLink handles logout
      const graphQLErrors = (error as { graphQLErrors?: Array<{ extensions?: { code?: string } }> }).graphQLErrors;
      const isAuthError = graphQLErrors?.some(
        (err) => err.extensions?.code === 'UNAUTHENTICATED'
      );
      if (!isAuthError) {
        showToast('error', 'Failed to load recordings');
      }
    }
  }, [error, showToast]);

  const today = new Date();
  const dayOfMonth = today.getDate();
  const month = today.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  const dayOfWeek = today.toLocaleDateString('en-US', { weekday: 'long' });

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpenMenuId(null);
      }
    };

    if (openMenuId) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [openMenuId]);

  const formatSessionDate = (dateString: string) => {
    // Handle various date formats
    // If dateString is already a valid ISO string or standard date string
    const date = new Date(dateString);

    // Check if the date is valid
    if (isNaN(date.getTime())) {
      logger.error('Invalid date string:', dateString);
      // Return default values for invalid dates
      return {
        dayOfWeek: 'Unknown',
        day: 0,
        month: 'N/A',
      };
    }

    return {
      dayOfWeek: date.toLocaleDateString('en-US', { weekday: 'long' }),
      day: date.getDate(),
      month: date.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
    };
  };

  const formatTime = (timeString: string) => {
    const [hours, minutes] = timeString.split(':');
    const hour = parseInt(hours);
    const hour12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
    const ampm = hour < 12 ? 'AM' : 'PM';
    return `${hour12}:${minutes} ${ampm}`;
  };

  const getTimezoneAbbr = (timezone: string) => {
    // Extract GMT offset from timezone
    const date = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      timeZoneName: 'short',
    });
    const parts = formatter.formatToParts(date);
    const tzPart = parts.find(part => part.type === 'timeZoneName');
    return tzPart?.value || 'GMT';
  };

  const getTimeUntilSession = (dateString: string, startTime: string) => {
    const sessionDate = new Date(`${dateString}T${startTime}`);
    const now = new Date();
    const diffMs = sessionDate.getTime() - now.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));

    if (diffDays > 0) {
      return `In ${diffDays}d`;
    } else if (diffHours > 0) {
      return `In ${diffHours}h`;
    } else {
      return 'Starting soon';
    }
  };

  const handleEditSession = (sessionId: string) => {
    setOpenMenuId(null);
    setEditingSessionId(sessionId);
    setIsEditModalOpen(true);
  };

  const handleGoToProject = (session: Session) => {
    setOpenMenuId(null);
    // Route by the studio (project) id, not the session id. Fall back to the
    // studios list if the session was never linked to a project.
    router.push(session.projectId ? `/dashboard/projects/${session.projectId}` : '/dashboard/projects');
  };

  const handleCopyJoinLink = (session: Session) => {
    setOpenMenuId(null);
    if (!session.shareToken) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    navigator.clipboard.writeText(`${origin}/join/${session.shareToken}`);
    showToast('success', 'Join link copied — anyone with it can join');
  };

  const handleCopyToCalendar = (session: Session) => {
    setOpenMenuId(null);
    // Create Google Calendar URL
    const startDateTime = `${session.date}T${session.startTime}:00`;
    const endDateTime = `${session.date}T${session.endTime}:00`;
    const title = encodeURIComponent(session.name);
    const details = encodeURIComponent(session.description || '');

    const calendarUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${startDateTime.replace(/[-:]/g, '')}/${endDateTime.replace(/[-:]/g, '')}&details=${details}&ctz=${session.timezone}`;

    window.open(calendarUrl, '_blank');
    showToast('success', 'Opening Google Calendar');
  };

  const handleRemoveSession = async (sessionId: string) => {
    setOpenMenuId(null);

    if (!confirm('Are you sure you want to delete this recording?')) {
      return;
    }

    try {
      await deleteSession(sessionId);
      showToast('success', 'Recording deleted');
    } catch (error) {
      logger.error('Failed to delete session:', error);
      showToast('error', 'Failed to delete recording');
    }
  };

  return (
    <DashboardShell
      title="Schedule"
      action={
        <Button size="sm" onClick={() => setIsModalOpen(true)}>
          <Plus size={16} /> Schedule recording
        </Button>
      }
    >
      {loading ? (
        <div className="flex min-h-[calc(100vh-12rem)] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-cue-lime" />
        </div>
      ) : sessions.length === 0 ? (
        // Empty State
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="flex min-h-[calc(100vh-16rem)] flex-col items-center justify-center text-center"
        >
          {/* Calendar Date Display */}
          <div className="mb-8 w-32 rounded-cue-lg border border-cue-lime/25 bg-cue-lime/[0.06] p-6">
            <div className="font-cockpit text-[11px] font-semibold uppercase tracking-wider text-cue-lime">
              {dayOfWeek}
            </div>
            <div className="my-1 text-6xl font-bold leading-none text-cue-text">
              {dayOfMonth}
            </div>
            <div className="font-cockpit text-xs font-semibold uppercase tracking-wider text-cue-muted">
              {month}
            </div>
          </div>

          <h3 className="font-display text-2xl font-medium tracking-tight">No upcoming recordings</h3>
          <p className="mt-2 max-w-md text-cue-muted">
            Plan a recording in advance. Choose a date and time, then invite others to join or watch.
          </p>

          <Button className="mt-6" onClick={() => setIsModalOpen(true)}>
            <Plus size={16} /> Schedule recording
          </Button>
        </motion.div>
      ) : (
        <>
          {/* Header summary */}
          <div className="mb-6 flex items-center gap-2 text-sm text-cue-muted">
            <CalendarRange size={16} className="text-cue-lime" />
            <span>{sessions.length} session{sessions.length !== 1 ? 's' : ''} scheduled</span>
          </div>

          {/* Sessions Timeline List */}
          <div className="space-y-3">
            {sessions.map((session, index) => {
              const sessionDate = formatSessionDate(session.date);
              return (
                <motion.div
                  key={session.id}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: index * 0.05 }}
                  className={`relative ${openMenuId === session.id ? 'z-50' : 'z-10'}`}
                >
                  <div className="flex items-stretch overflow-hidden rounded-cue-lg border border-white/[0.08] bg-cue-surface">
                    {/* Calendar tab — date as a connected block on the left */}
                    <div className={`flex w-16 flex-none flex-col items-center justify-center border-r border-white/[0.06] leading-none ${session.status === 'live' ? 'bg-cue-danger/10' : 'bg-cue-raised'}`}>
                      {session.status === 'live' ? (
                        <>
                          <span className="font-cockpit text-[9px] font-semibold tracking-wider text-cue-danger">LIVE</span>
                          <span className="mt-1.5 h-2 w-2 animate-pulse rounded-full bg-cue-danger" />
                        </>
                      ) : (
                        <>
                          <span className="font-cockpit text-[9px] font-semibold tracking-wider text-cue-lime">{sessionDate.month}</span>
                          <span className="mt-0.5 font-display text-[24px] font-medium leading-none text-cue-text">{sessionDate.day}</span>
                        </>
                      )}
                    </div>

                    {/* Body */}
                    <div className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h3 className="truncate font-medium text-cue-text">{session.name}</h3>
                          <Badge tone={STATUS_TONE[session.status]} dot={session.status === 'live'}>
                            {session.status}
                          </Badge>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm">
                          <span className="font-medium text-cue-lime">{formatTime(session.startTime)}–{formatTime(session.endTime)}</span>
                          <span className="text-cue-faint">·</span>
                          <span className="text-cue-muted">{getTimezoneAbbr(session.timezone)}</span>
                          <span className="text-cue-faint">·</span>
                          <span className="text-cue-muted">{session.invitees.length === 0 ? 'No guests' : `${session.invitees.length} guest${session.invitees.length !== 1 ? 's' : ''}`}</span>
                          {getTimeUntilSession(session.date, session.startTime) && (
                            <><span className="text-cue-faint">·</span><span className="text-cue-muted">{getTimeUntilSession(session.date, session.startTime)}</span></>
                          )}
                        </div>
                      </div>

                      {/* Actions */}
                      <Button
                        variant={session.status === 'live' ? 'primary' : 'subtle'}
                        size="sm"
                        onClick={() => router.push(`/studio/${session.id}/lobby`)}
                      >
                        {session.status === 'live' ? 'Join' : 'Start'}
                      </Button>
                      <div className="relative" ref={openMenuId === session.id ? menuRef : null}>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuId(openMenuId === session.id ? null : session.id);
                          }}
                          className="rounded-cue p-2 text-cue-muted transition-colors hover:bg-white/10 hover:text-cue-text"
                          aria-label="Recording options"
                        >
                          <MoreVertical size={18} />
                        </button>

                        {/* Dropdown Menu */}
                        <AnimatePresence>
                          {openMenuId === session.id && (
                            <motion.div
                              initial={{ opacity: 0, scale: 0.95, y: -10 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.95, y: -10 }}
                              transition={{ duration: 0.15 }}
                              className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-cue-lg border border-white/10 bg-cue-overlay shadow-cue-panel"
                            >
                              {session.shareToken && (
                                <button
                                  onClick={() => handleCopyJoinLink(session)}
                                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-cue-text transition-colors hover:bg-white/[0.06]"
                                >
                                  <Link2 size={16} className="text-cue-muted" />
                                  Copy join link
                                </button>
                              )}

                              <button
                                onClick={() => handleEditSession(session.id)}
                                className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-cue-text transition-colors hover:bg-white/[0.06]"
                              >
                                <Pencil size={16} className="text-cue-muted" />
                                Edit session
                              </button>

                              <button
                                onClick={() => handleGoToProject(session)}
                                className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-cue-text transition-colors hover:bg-white/[0.06]"
                              >
                                <FolderOpen size={16} className="text-cue-muted" />
                                Go to project
                              </button>

                              <button
                                onClick={() => handleCopyToCalendar(session)}
                                className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-cue-text transition-colors hover:bg-white/[0.06]"
                              >
                                <CalendarPlus size={16} className="text-cue-muted" />
                                Copy to Google Calendar
                              </button>

                              <div className="my-1 border-t border-white/[0.06]" />

                              <button
                                onClick={() => handleRemoveSession(session.id)}
                                className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-cue-danger transition-colors hover:bg-cue-danger/10"
                              >
                                <Trash2 size={16} />
                                Remove
                              </button>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </>
      )}

      {/* Create Session Modal */}
      <CreateSessionModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSuccess={refetchSessions}
      />

      {/* Edit Session — same drawer as create, in edit mode */}
      {editingSessionId && isEditModalOpen && (
        <CreateSessionModal
          isOpen={isEditModalOpen}
          editSessionId={editingSessionId}
          onClose={() => {
            setIsEditModalOpen(false);
            setEditingSessionId(null);
          }}
          onSuccess={refetchSessions}
        />
      )}
    </DashboardShell>
  );
}
