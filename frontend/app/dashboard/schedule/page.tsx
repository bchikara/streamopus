'use client';

import { logger } from '@/lib/logger';

import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import DashboardLayout from '@/components/dashboard/DashboardLayout';
import CreateSessionModal from '@/components/CreateSessionModal';
import EditSessionModal from '@/components/EditSessionModal';
import { useToast } from '@/contexts/ToastContext';
import { useSession } from '@/contexts/SessionContext';
import { useRouter } from 'next/navigation';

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
}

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
        showToast('error', 'Failed to load sessions');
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

  const handleGoToProject = (sessionId: string) => {
    setOpenMenuId(null);
    router.push(`/dashboard/projects/${sessionId}`);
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

    if (!confirm('Are you sure you want to delete this session?')) {
      return;
    }

    try {
      await deleteSession(sessionId);
      showToast('success', 'Session deleted successfully');
    } catch (error) {
      logger.error('Failed to delete session:', error);
      showToast('error', 'Failed to delete session');
    }
  };

  return (
    <DashboardLayout>
      {loading ? (
        <div className="p-8 relative z-10 flex items-center justify-center min-h-[calc(100vh-4rem)]">
          <div className="spinner" />
        </div>
      ) : sessions.length === 0 ? (
        <div className="p-8 relative z-10 flex items-center justify-center min-h-[calc(100vh-4rem)]">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="text-center max-w-2xl"
          >
            {/* Calendar Date Display */}
            <div className="inline-flex flex-col items-center mb-8">
              <div className="glass-card rounded-2xl p-6 border border-white/10 w-32">
                <div className="text-gray-400 text-xs font-semibold uppercase mb-1">
                  {dayOfWeek}
                </div>
                <div className="text-6xl font-bold text-white mb-1">
                  {dayOfMonth}
                </div>
                <div className="text-gray-400 text-sm font-semibold uppercase">
                  {month}
                </div>
              </div>
            </div>

            {/* Empty State Content */}
            <h2 className="text-3xl font-bold text-white mb-4">
              No upcoming sessions
            </h2>
            <p className="text-gray-400 mb-8 max-w-md mx-auto">
              Plan your sessions in advance. Choose a date and time, then invite others to join or watch your event.
            </p>

            {/* Action Buttons */}
            <div className="flex items-center justify-center gap-4">
              <button
                onClick={() => setIsModalOpen(true)}
                className="btn-primary px-6 py-3 rounded-xl flex items-center gap-2"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                <span className="font-semibold">New session</span>
              </button>

              <button className="px-6 py-3 rounded-xl bg-gradient-to-r from-green-600 to-emerald-600 text-white font-semibold hover:from-green-500 hover:to-emerald-500 transition-all shadow-lg flex items-center gap-2">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                <span>New webinar</span>
              </button>
            </div>

            {/* Help Text */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.5, delay: 0.3 }}
              className="mt-12 text-sm text-gray-500"
            >
              <p>💡 Pro tip: Schedule recurring sessions to save time</p>
            </motion.div>
          </motion.div>
        </div>
      ) : (
        <div className="p-8 relative z-10">
          {/* Header */}
          <div className="flex items-center justify-between mb-8">
            <div>
              <h1 className="text-4xl font-bold text-white mb-2">Scheduled sessions</h1>
              <p className="text-gray-400 text-sm">{sessions.length}/{sessions.length} sessions scheduled</p>
            </div>
            <div className="flex items-center gap-3">
              <button className="px-4 py-2 bg-white/5 border border-white/10 rounded-xl text-gray-300 hover:bg-white/10 transition-all flex items-center gap-2">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v12" />
                </svg>
                <span className="text-sm">Upcoming</span>
              </button>
              <button
                onClick={() => setIsModalOpen(true)}
                className="btn-primary px-5 py-2 rounded-xl flex items-center gap-2"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                <span className="font-semibold">New</span>
              </button>
            </div>
          </div>

          {/* Sessions Timeline List */}
          <div className="space-y-4">
            {sessions.map((session) => {
              const sessionDate = formatSessionDate(session.date);
              return (
                <motion.div
                  key={session.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3 }}
                  className={`flex items-center gap-6 p-6 bg-white/5 backdrop-blur-sm border border-white/10 rounded-2xl hover:bg-white/10 hover:border-white/20 transition-all group relative ${openMenuId === session.id ? 'z-50' : 'z-10'}`}
                >
                  {/* Date Badge */}
                  <div className="flex flex-col items-center shrink-0 w-20">
                    <div className="text-gray-500 text-xs font-medium mb-1">
                      {sessionDate.dayOfWeek}
                    </div>
                    <div className="text-white text-4xl font-bold leading-none mb-1">
                      {sessionDate.day}
                    </div>
                    <div className="text-gray-500 text-sm font-semibold">
                      {sessionDate.month}
                    </div>
                  </div>

                  {/* Session Details */}
                  <div className="flex-1 min-w-0">
                    <h3 className="text-xl font-semibold text-white mb-2 group-hover:text-opus-purple-400 transition-colors">
                      {session.name}
                    </h3>

                    <div className="flex items-center gap-4 text-sm text-gray-400">
                      {/* Time */}
                      <div className="flex items-center gap-2">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span>
                          {formatTime(session.startTime)} - {formatTime(session.endTime)} ({getTimezoneAbbr(session.timezone)}) {getTimeUntilSession(session.date, session.startTime)}
                        </span>
                      </div>
                    </div>

                    {/* Invitees */}
                    <div className="flex items-center gap-2 text-sm text-gray-400 mt-2">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                      </svg>
                      <span>
                        {session.invitees.length === 0 ? 'No-one invited' : `${session.invitees.length} invited`}
                      </span>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      onClick={() => router.push(`/studio/setup/${session.id}`)}
                      className="px-6 py-2.5 bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl text-white font-semibold transition-all"
                    >
                      Start session
                    </button>
                    <div className="relative" ref={openMenuId === session.id ? menuRef : null}>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuId(openMenuId === session.id ? null : session.id);
                        }}
                        className="p-2 hover:bg-white/10 rounded-xl transition-all text-gray-400 hover:text-white"
                      >
                        <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
                        </svg>
                      </button>

                      {/* Dropdown Menu */}
                      <AnimatePresence>
                        {openMenuId === session.id && (
                          <motion.div
                            initial={{ opacity: 0, scale: 0.95, y: -10 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: -10 }}
                            transition={{ duration: 0.15 }}
                            className="absolute right-0 top-full mt-2 w-56 bg-white/10 backdrop-blur-xl border border-white/20 rounded-xl shadow-2xl overflow-hidden z-50"
                          >
                            <button
                              onClick={() => handleEditSession(session.id)}
                              className="w-full px-4 py-3 text-left text-sm text-white hover:bg-white/10 transition-all flex items-center gap-3"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                              </svg>
                              Edit session
                            </button>

                            <button
                              onClick={() => handleGoToProject(session.id)}
                              className="w-full px-4 py-3 text-left text-sm text-white hover:bg-white/10 transition-all flex items-center gap-3"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                              </svg>
                              Go to project
                            </button>

                            <button
                              onClick={() => handleCopyToCalendar(session)}
                              className="w-full px-4 py-3 text-left text-sm text-white hover:bg-white/10 transition-all flex items-center gap-3"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                              </svg>
                              Copy to Google Calendar
                            </button>

                            <div className="border-t border-white/10 my-1"></div>

                            <button
                              onClick={() => handleRemoveSession(session.id)}
                              className="w-full px-4 py-3 text-left text-sm text-red-400 hover:bg-red-500/10 transition-all flex items-center gap-3"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                              Remove
                            </button>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      )}

      {/* Create Session Modal */}
      <CreateSessionModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSuccess={refetchSessions}
      />

      {/* Edit Session Modal */}
      {editingSessionId && (
        <EditSessionModal
          isOpen={isEditModalOpen}
          onClose={() => {
            setIsEditModalOpen(false);
            setEditingSessionId(null);
          }}
          onSuccess={refetchSessions}
          sessionId={editingSessionId}
        />
      )}
    </DashboardLayout>
  );
}
