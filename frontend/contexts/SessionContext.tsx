'use client';

import { apiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { PaywallError } from '@/lib/billing/paywall';
import { onReachability } from '@/lib/net/reachability';
import { useUserProfile } from '@/contexts/UserProfileContext';

import React, { createContext, useContext, useState, useCallback, ReactNode } from 'react';

interface Invitee {
  email: string;
  role: 'guest' | 'audience' | 'producer';
  /** When Cue last emailed this person the invite. */
  invitedAt?: string;
}

export interface Session {
  id: string;
  userId: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  description?: string;
  /** 'meeting': transcript only, nothing recorded. Missing means a show. */
  kind?: 'show' | 'meeting';
  /** A meeting's starting state; unset on older sessions (notes on). */
  meetingNotes?: 'off' | 'on';
  invitees: Invitee[];
  preRecordedContent: boolean;
  audienceRegistration: boolean;
  liveStreamDestinations: boolean;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  projectId?: string;
  shareToken?: string;
  /** One date of a repeating booking (backend models/SessionSeries.ts) and whether it was changed on its own. */
  seriesId?: string;
  seriesIndex?: number;
  seriesDate?: string;
  seriesDetached?: boolean;
  /** People who entered through the join link, with their green-room check. */
  crew?: CrewMember[];
  /** The setup the show streams with: chosen at booking or in the studio (backend services/bookingSetup.ts). */
  live?: { setupId?: string };
}

export interface CrewMember {
  userId: string;
  name: string;
  role: 'producer' | 'guest';
  joinedAt: string;
  check?: { camera: boolean; mic: boolean; at: string };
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
  preRecordedMediaIds?: string[];
  streamDestinations?: string[];
  /** 'meeting': a team meeting with a live transcript (recorded only when the host presses Record). */
  kind?: 'show' | 'meeting';
  /** A meeting's waiting room from the start: each new person knocks (backend utils/meetingRoom.ts). */
  waitingRoom?: boolean;
  /** A meeting's starting state (mtg-plain-call): 'off' = just a call until the host turns notes on (the default). */
  meetingNotes?: 'off' | 'on';
  /** One of the host's own setups: where the show streams, preselected at Go live. */
  setupId?: string;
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
  /** '' clears it (backend services/bookingSetup.ts). */
  setupId?: string;
}


interface SessionContextType {
  sessions: Session[];
  loading: boolean;
  error: unknown;
  /** The list has loaded at least once (an empty list then really means nothing booked). */
  loaded: boolean;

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
  refetchSessions: () => Promise<void>;

  projectIdForSession: string | null;
  setProjectIdForSession: (id: string | null) => void;

  statusFilter: 'all' | 'scheduled' | 'live' | 'completed' | 'cancelled';
  setStatusFilter: (filter: 'all' | 'scheduled' | 'live' | 'completed' | 'cancelled') => void;

  sortBy: 'date' | 'name' | 'status';
  setSortBy: (sort: 'date' | 'name' | 'status') => void;
}

const SessionContext = createContext<SessionContextType | undefined>(undefined);

function apiBase(): string {
  return apiOrigin();
}

function authHeaders(): HeadersInit {
  // The kept token as a bearer; a cookie-only sign-in sends the HTTP-only cookie instead (credentials: 'include').
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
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
    // A refused action (trial ended): the upgrade dialog says why (lib/billing/paywall.ts), so callers stay quiet.
    if (res.status === 402) throw new PaywallError(body || res.statusText);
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
  const [statusFilter, setStatusFilter] = useState<'all' | 'scheduled' | 'live' | 'completed' | 'cancelled'>('all');
  const [sortBy, setSortBy] = useState<'date' | 'name' | 'status'>('date');
  const [projectIdForSession, setProjectIdForSession] = useState<string | null>(null);

  // A new show over REST (POST /api/projects); returns its id.
  const createProjectRest = async (input: { name: string; description?: string; sessionId?: string }): Promise<string | undefined> => {
    const body = await apiFetch<{ show?: { id?: string } }>('/api/projects', { method: 'POST', body: JSON.stringify(input) });
    return body.show?.id;
  };

  const [loaded, setLoaded] = useState(false);
  const refetchSessions = useCallback(async () => {
    try {
      setLoading(true);
      // Capped at 15 s so a hung request ends in Try again, not an endless "Loading".
      const data = await apiFetch<{ sessions?: Session[] } | Session[]>('/api/sessions?limit=200', { signal: AbortSignal.timeout(15_000) });
      setSessions(Array.isArray(data) ? data : data.sessions ?? []);
      setLoaded(true);
      setError(null);
    } catch (err) {
      logger.error('Failed to fetch sessions:', err);
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch sessions on mount if authenticated
  // Signed in = the profile answered, with a kept token or the HTTP-only cookie alone (lib/auth/sessionRules.ts).
  const signedInAs = useUserProfile().user?.id ?? null;
  React.useEffect(() => {
    if (signedInAs) void refetchSessions();
  }, [signedInAs, refetchSessions]);

  // Cue reachable again after an outage: bring the list up to date.
  React.useEffect(() => onReachability((up) => {
    if (up && signedInAs) void refetchSessions();
  }), [signedInAs, refetchSessions]);

  const createSession = async (input: CreateSessionInput, existingProjectId?: string): Promise<Session> => {
    try {
      // POST /api/sessions responds { success, message, session }. The session
      // is a raw Mongoose doc serialized to JSON — it carries `_id`, not the
      // virtual `id` (the model has no toJSON virtuals), so read either.
      const created = await apiFetch<{ session: Session & { _id?: string } }>('/api/sessions', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      const raw = created.session;
      const sessionId = raw?.id || raw?._id;
      if (!sessionId) throw new Error('Session creation returned no id');
      // Normalize so callers always get `.id`.
      const session: Session = { ...raw, id: sessionId };

      // Link the session to a studio. The session itself is already created
      // (above) — if linking fails we still return the session rather than
      // throwing away a successful create. Each step logs precisely so a
      // failure points at the studio link, not the (working) session POST.
      try {
        let linkProjectId = existingProjectId;
        if (!linkProjectId) {
          linkProjectId = await createProjectRest({ name: input.name, description: input.description || undefined, sessionId });
        }
        if (linkProjectId) {
          await apiFetch(`/api/sessions/${sessionId}`, {
            method: 'PUT',
            body: JSON.stringify({ projectId: linkProjectId }),
          });
          session.projectId = linkProjectId; // surface for callers (navigate into studio)
        }
      } catch (linkErr) {
        logger.error('Session created but linking it to a studio failed:', linkErr);
        // non-fatal — the session exists; surface but don't lose it
      }

      await refetchSessions();
      return session;
    } catch (err) {
      logger.error('Failed to create session (POST /api/sessions):', err);
      throw err;
    }
  };

  const createProject = async (name?: string, description?: string): Promise<string> => {
    const projectId = await createProjectRest({ name: name?.trim() || 'Untitled', description: description?.trim() || undefined });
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
      // PUT also responds { success, message, session } — unwrap it.
      const updated = await apiFetch<{ session: Session }>(`/api/sessions/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
      await refetchSessions();
      return updated.session;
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


  const value = {
    sessions,
    loading,
    error,
    loaded,
    currentSession,
    setCurrentSession,
    createSession,
    createQuickSession,
    createProject,
    updateSession,
    deleteSession,
    refetchSessions,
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
