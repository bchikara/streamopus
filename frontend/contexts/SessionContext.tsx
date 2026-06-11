'use client';

import { logger } from '@/lib/logger';

import React, { createContext, useContext, useState, useCallback, ReactNode } from 'react';
import { useMutation } from '@apollo/client/react';
import { CREATE_PROJECT, GET_PROJECTS } from '@/lib/graphql/projects';

interface Invitee {
  email: string;
  role: 'guest' | 'audience' | 'producer';
}

interface Session {
  id: string;
  userId: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  description?: string;
  invitees: Invitee[];
  preRecordedContent: boolean;
  audienceRegistration: boolean;
  liveStreamDestinations: boolean;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

interface CreateSessionInput {
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  description?: string;
  invitees?: Invitee[];
  preRecordedContent?: boolean;
  audienceRegistration?: boolean;
  liveStreamDestinations?: boolean;
}

interface UpdateSessionInput {
  name?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  timezone?: string;
  description?: string;
  invitees?: Invitee[];
  preRecordedContent?: boolean;
  audienceRegistration?: boolean;
  liveStreamDestinations?: boolean;
  status?: 'scheduled' | 'live' | 'completed' | 'cancelled';
  projectId?: string;
}

interface SendInviteInput {
  email: string;
  sessionName: string;
  sessionDate: string;
  sessionTime: string;
  inviterName: string;
}

interface SessionContextType {
  sessions: Session[];
  loading: boolean;
  error: unknown;

  currentSession: Session | null;
  setCurrentSession: (session: Session | null) => void;

  createSession: (input: CreateSessionInput, existingProjectId?: string) => Promise<Session>;
  /**
   * Zero-friction session creation for the "Record now" path. Fills in
   * date/time/timezone defaults so the caller only optionally supplies a name.
   */
  createQuickSession: (name?: string, existingProjectId?: string) => Promise<Session>;
  /**
   * Create a standalone Project with no Session attached. The durable container
   * (recordings/edits/exports live here); sessions are optional scheduling on top.
   * Returns the new project's id.
   */
  createProject: (name?: string, description?: string) => Promise<string>;
  updateSession: (id: string, input: UpdateSessionInput) => Promise<Session>;
  deleteSession: (id: string) => Promise<void>;
  sendInvite: (input: SendInviteInput) => Promise<void>;
  refetchSessions: () => Promise<void>;

  createSessionModalOpen: boolean;
  setCreateSessionModalOpen: (open: boolean) => void;

  editSessionModalOpen: boolean;
  setEditSessionModalOpen: (open: boolean) => void;

  sessionDetailsModalOpen: boolean;
  setSessionDetailsModalOpen: (open: boolean) => void;

  projectIdForSession: string | null;
  setProjectIdForSession: (id: string | null) => void;

  statusFilter: 'all' | 'scheduled' | 'live' | 'completed' | 'cancelled';
  setStatusFilter: (filter: 'all' | 'scheduled' | 'live' | 'completed' | 'cancelled') => void;

  sortBy: 'date' | 'name' | 'status';
  setSortBy: (sort: 'date' | 'name' | 'status') => void;
}

const SessionContext = createContext<SessionContextType | undefined>(undefined);

function apiBase(): string {
  if (typeof window === 'undefined') return 'http://localhost:8000';
  const { hostname, protocol } = window.location;
  return `${protocol}//${hostname}:8000`;
}

function authHeaders(): HeadersInit {
  // Mirror the Apollo auth link: prefer localStorage 'token', then fall back to
  // the accessToken cookie. Without this fallback, REST calls (e.g. session
  // delete) send no Authorization header when auth lives in the cookie → 401
  // → "Failed to remove recording", even though GraphQL works.
  let token: string | null = null;
  if (typeof window !== 'undefined') {
    token = localStorage.getItem('token');
    if (!token) {
      const cookie = document.cookie.split(';').find((c) => c.trim().startsWith('accessToken='));
      if (cookie) token = cookie.split('=')[1]?.trim() || null;
    }
  }
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function apiFetch<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    ...init,
    credentials: 'include',
    headers: { ...authHeaders(), ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(body || res.statusText);
  }
  return res.json();
}

/**
 * Sensible defaults for a session created without explicit scheduling — used by
 * the "Record now" path and as the modal's pre-filled state. Start time is
 * rounded up to the next 15 minutes; end time is one hour later.
 */
export function defaultSessionFields(): Pick<CreateSessionInput, 'date' | 'startTime' | 'endTime' | 'timezone'> {
  const now = new Date();
  const roundedMinute = Math.ceil(now.getMinutes() / 15) * 15;
  const startHour = (roundedMinute === 60 ? now.getHours() + 1 : now.getHours()) % 24;
  const startMinute = roundedMinute === 60 ? 0 : roundedMinute;
  const fmt = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return {
    date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
    startTime: fmt(startHour, startMinute),
    endTime: fmt((startHour + 1) % 24, startMinute),
    timezone: typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'America/New_York',
  };
}

/** Auto-generated session name, e.g. "Recording – Jun 10". */
export function defaultSessionName(): string {
  const now = new Date();
  const month = now.toLocaleString('en-US', { month: 'short' });
  return `Recording – ${month} ${now.getDate()}`;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [currentSession, setCurrentSession] = useState<Session | null>(null);
  const [createSessionModalOpen, setCreateSessionModalOpen] = useState(false);
  const [editSessionModalOpen, setEditSessionModalOpen] = useState(false);
  const [sessionDetailsModalOpen, setSessionDetailsModalOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'scheduled' | 'live' | 'completed' | 'cancelled'>('all');
  const [sortBy, setSortBy] = useState<'date' | 'name' | 'status'>('date');
  const [projectIdForSession, setProjectIdForSession] = useState<string | null>(null);

  // Project creation still uses GraphQL (correct — project data is nested)
  const [createProjectMutation] = useMutation(CREATE_PROJECT, {
    refetchQueries: [{ query: GET_PROJECTS }],
    awaitRefetchQueries: true,
  });

  const refetchSessions = useCallback(async () => {
    try {
      setLoading(true);
      const data = await apiFetch<{ sessions?: Session[] } | Session[]>('/api/sessions');
      setSessions(Array.isArray(data) ? data : data.sessions ?? []);
      setError(null);
    } catch (err) {
      logger.error('Failed to fetch sessions:', err);
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch sessions on mount if authenticated
  React.useEffect(() => {
    const hasToken =
      (typeof window !== 'undefined' && !!localStorage.getItem('token')) ||
      document.cookie.includes('accessToken=');
    if (hasToken) refetchSessions();
  }, [refetchSessions]);

  const createSession = async (input: CreateSessionInput, existingProjectId?: string): Promise<Session> => {
    try {
      const session = await apiFetch<Session>('/api/sessions', {
        method: 'POST',
        body: JSON.stringify(input),
      });

      const sessionId = session.id;

      if (existingProjectId) {
        await apiFetch(`/api/sessions/${sessionId}`, {
          method: 'PUT',
          body: JSON.stringify({ projectId: existingProjectId }),
        });
      } else {
        const { data: projectData } = await createProjectMutation({
          variables: {
            input: {
              name: input.name,
              description: input.description,
              sessionId,
            },
          },
        });

        const projectId = (projectData as { createProject?: { project?: { id?: string } } })?.createProject?.project?.id;
        if (projectId) {
          await apiFetch(`/api/sessions/${sessionId}`, {
            method: 'PUT',
            body: JSON.stringify({ projectId }),
          });
        }
      }

      await refetchSessions();
      return session;
    } catch (err) {
      logger.error('Failed to create session:', err);
      throw err;
    }
  };

  const createProject = async (name?: string, description?: string): Promise<string> => {
    const { data } = await createProjectMutation({
      variables: { input: { name: name?.trim() || 'Untitled', description: description?.trim() || undefined } },
    });
    const projectId = (data as { createProject?: { project?: { id?: string } } })?.createProject?.project?.id;
    if (!projectId) throw new Error('Project creation returned no id');
    return projectId;
  };

  const createQuickSession = async (name?: string, existingProjectId?: string): Promise<Session> => {
    return createSession(
      { name: name?.trim() || defaultSessionName(), ...defaultSessionFields() },
      existingProjectId,
    );
  };

  const updateSession = async (id: string, input: UpdateSessionInput): Promise<Session> => {
    try {
      const session = await apiFetch<Session>(`/api/sessions/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
      await refetchSessions();
      return session;
    } catch (err) {
      logger.error('Failed to update session:', err);
      throw err;
    }
  };

  const deleteSession = async (id: string): Promise<void> => {
    try {
      await apiFetch(`/api/sessions/${id}`, { method: 'DELETE' });
      setSessions((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      logger.error('Failed to delete session:', err);
      throw err;
    }
  };

  const sendInvite = async (input: SendInviteInput): Promise<void> => {
    try {
      await apiFetch('/api/invite/send', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    } catch (err) {
      logger.error('Failed to send invite:', err);
      throw err;
    }
  };

  const value = {
    sessions,
    loading,
    error,
    currentSession,
    setCurrentSession,
    createSession,
    createQuickSession,
    createProject,
    updateSession,
    deleteSession,
    sendInvite,
    refetchSessions,
    createSessionModalOpen,
    setCreateSessionModalOpen,
    editSessionModalOpen,
    setEditSessionModalOpen,
    sessionDetailsModalOpen,
    setSessionDetailsModalOpen,
    projectIdForSession,
    setProjectIdForSession,
    statusFilter,
    setStatusFilter,
    sortBy,
    setSortBy,
  };

  return (
    <SessionContext.Provider value={value}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const context = useContext(SessionContext);
  if (context === undefined) {
    throw new Error('useSession must be used within a SessionProvider');
  }
  return context;
}
