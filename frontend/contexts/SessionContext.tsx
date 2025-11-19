'use client';

import React, { createContext, useContext, useState, ReactNode } from 'react';
import { useQuery, useMutation } from '@apollo/client/react';
import {
  GET_MY_SESSIONS,
  CREATE_SESSION,
  UPDATE_SESSION,
  DELETE_SESSION,
  SEND_INVITE,
} from '@/lib/graphql/sessions';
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
  // Sessions data
  sessions: Session[];
  loading: boolean;
  error: any;

  // Current session (for editing or viewing)
  currentSession: Session | null;
  setCurrentSession: (session: Session | null) => void;

  // Actions
  createSession: (input: CreateSessionInput, existingProjectId?: string) => Promise<Session>;
  updateSession: (id: string, input: UpdateSessionInput) => Promise<Session>;
  deleteSession: (id: string) => Promise<void>;
  sendInvite: (input: SendInviteInput) => Promise<void>;
  refetchSessions: () => Promise<void>;

  // Modal states
  createSessionModalOpen: boolean;
  setCreateSessionModalOpen: (open: boolean) => void;

  editSessionModalOpen: boolean;
  setEditSessionModalOpen: (open: boolean) => void;

  sessionDetailsModalOpen: boolean;
  setSessionDetailsModalOpen: (open: boolean) => void;

  // Project ID for linking session
  projectIdForSession: string | null;
  setProjectIdForSession: (id: string | null) => void;

  // Filter/Sort
  statusFilter: 'all' | 'scheduled' | 'live' | 'completed' | 'cancelled';
  setStatusFilter: (filter: 'all' | 'scheduled' | 'live' | 'completed' | 'cancelled') => void;

  sortBy: 'date' | 'name' | 'status';
  setSortBy: (sort: 'date' | 'name' | 'status') => void;
}

const SessionContext = createContext<SessionContextType | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [currentSession, setCurrentSession] = useState<Session | null>(null);
  const [createSessionModalOpen, setCreateSessionModalOpen] = useState(false);
  const [editSessionModalOpen, setEditSessionModalOpen] = useState(false);
  const [sessionDetailsModalOpen, setSessionDetailsModalOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'scheduled' | 'live' | 'completed' | 'cancelled'>('all');
  const [sortBy, setSortBy] = useState<'date' | 'name' | 'status'>('date');
  const [projectIdForSession, setProjectIdForSession] = useState<string | null>(null);

  // Check if token exists before running query (Discord approach)
  // Use state to make it reactive
  const [hasToken, setHasToken] = React.useState(false);

  React.useEffect(() => {
    const checkToken = () => {
      if (typeof window === 'undefined') return false;
      const localToken = localStorage.getItem('token');
      const cookies = document.cookie.split(';');
      const accessTokenCookie = cookies.find(c => c.trim().startsWith('accessToken='));
      const hasTokenValue = !!(localToken || accessTokenCookie);
      console.log('🔑 SessionContext hasToken check:', { localToken: !!localToken, cookie: !!accessTokenCookie, hasToken: hasTokenValue });
      return hasTokenValue;
    };

    // Check immediately
    setHasToken(checkToken());

    // Re-check when storage changes (cross-tab)
    const handleStorageChange = () => setHasToken(checkToken());
    window.addEventListener('storage', handleStorageChange);

    // Re-check when custom auth event fires (same-tab)
    window.addEventListener('auth-token-changed', handleStorageChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('auth-token-changed', handleStorageChange);
    };
  }, []);

  // Query to get user's sessions (skip if no token available)
  const { data, loading, error, refetch } = useQuery(GET_MY_SESSIONS, {
    fetchPolicy: 'cache-and-network',
    skip: !hasToken, // Don't run query if no token exists
  });

  // Mutations
  const [createSessionMutation] = useMutation(CREATE_SESSION);
  const [updateSessionMutation] = useMutation(UPDATE_SESSION);
  const [deleteSessionMutation] = useMutation(DELETE_SESSION);
  const [sendInviteMutation] = useMutation(SEND_INVITE);
  const [createProjectMutation] = useMutation(CREATE_PROJECT);

  const sessions = data?.mySessions || [];

  const createSession = async (input: CreateSessionInput, existingProjectId?: string): Promise<Session> => {
    try {
      // First, create the session
      const { data: sessionData } = await createSessionMutation({
        variables: { input },
      });

      const sessionId = sessionData?.createSession?.id;

      if (existingProjectId) {
        // Link to existing project
        if (sessionId) {
          await updateSessionMutation({
            variables: {
              id: sessionId,
              input: { projectId: existingProjectId },
            },
            refetchQueries: [{ query: GET_MY_SESSIONS }, { query: GET_PROJECTS }],
            awaitRefetchQueries: true,
          });
        }
      } else {
        // Create a new project linked to the session
        const { data: projectData } = await createProjectMutation({
          variables: {
            input: {
              name: input.name,
              description: input.description,
              sessionId: sessionId,
            },
          },
        });

        const projectId = projectData?.createProject?.id;

        // Update the session to link back to the project
        if (sessionId && projectId) {
          await updateSessionMutation({
            variables: {
              id: sessionId,
              input: { projectId },
            },
            refetchQueries: [{ query: GET_MY_SESSIONS }, { query: GET_PROJECTS }],
            awaitRefetchQueries: true,
          });
        }
      }

      return sessionData?.createSession;
    } catch (err) {
      console.error('Failed to create session:', err);
      throw err;
    }
  };

  const updateSession = async (id: string, input: UpdateSessionInput): Promise<Session> => {
    try {
      console.log('🔄 Updating session with id:', id, 'input:', input);
      const result = await updateSessionMutation({
        variables: { id, input },
        refetchQueries: [{ query: GET_MY_SESSIONS }],
        awaitRefetchQueries: true, // Wait for refetch to complete
      });

      console.log('📦 Full mutation result:', result);

      if (result.errors && result.errors.length > 0) {
        console.error('❌ GraphQL errors:', result.errors);
        throw new Error(result.errors[0].message);
      }

      if (!result.data?.updateSession) {
        console.error('❌ No data returned from updateSession mutation', result);
        throw new Error('No data returned from updateSession mutation');
      }

      console.log('✅ Session updated successfully:', result.data.updateSession);
      return result.data.updateSession;
    } catch (err) {
      console.error('Failed to update session:', err);
      throw err;
    }
  };

  const deleteSession = async (id: string): Promise<void> => {
    try {
      await deleteSessionMutation({
        variables: { id },
        refetchQueries: [{ query: GET_MY_SESSIONS }],
        awaitRefetchQueries: true, // Wait for refetch to complete
      });
    } catch (err) {
      console.error('Failed to delete session:', err);
      throw err;
    }
  };

  const sendInvite = async (input: SendInviteInput): Promise<void> => {
    try {
      await sendInviteMutation({
        variables: { input },
      });
    } catch (err) {
      console.error('Failed to send invite:', err);
      throw err;
    }
  };

  const refetchSessions = async () => {
    try {
      await refetch();
    } catch (err) {
      console.error('Failed to refetch sessions:', err);
    }
  };

  const value = {
    sessions,
    loading,
    error,
    currentSession,
    setCurrentSession,
    createSession,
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
