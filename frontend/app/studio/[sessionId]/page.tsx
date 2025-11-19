'use client';

import { use, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useQuery } from '@apollo/client/react';
import { GET_SESSION } from '@/lib/graphql/sessions';
import { useRecording } from '@/contexts/RecordingContext';

// Import different view components
import HostView from '@/components/studio/views/HostView';
import ProducerView from '@/components/studio/views/ProducerView';
import GuestView from '@/components/studio/views/GuestView';

// TODO: Mutation to add participant to session (implement when backend is ready)
// const ADD_PARTICIPANT_TO_SESSION = gql`
//   mutation AddParticipantToSession($sessionId: ID!, $userId: ID!, $role: String!) {
//     addParticipantToSession(sessionId: $sessionId, userId: $userId, role: $role) {
//       _id
//       participants {
//         userId
//         role
//       }
//     }
//   }
// `;

interface StudioPageProps {
  params: Promise<{
    sessionId: string;
  }>;
}

export default function StudioPage({ params }: StudioPageProps) {
  const { sessionId } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromSetup = searchParams.get('fromSetup') === 'true'; // Coming from setup page
  const inviteRole = searchParams.get('role') as 'guest' | 'producer' | null; // Role from invite link
  const { user, loading: userLoading } = useUserProfile();
  const [userRole, setUserRole] = useState<'host' | 'producer' | 'guest' | null>(null);
  const { startSession } = useRecording();
  // const [addParticipant] = useMutation(ADD_PARTICIPANT_TO_SESSION); // TODO: Implement when backend ready

  // Fetch session details to determine user's role
  const { data: sessionData, loading: sessionLoading } = useQuery<{ session: any }>(GET_SESSION, {
    variables: { id: sessionId },
    skip: !sessionId || !user,
  });

  // Redirect to setup page if not authenticated (guests can join without login)
  useEffect(() => {
    if (!userLoading && !user) {
      // For guests with invite link, redirect to setup page
      if (inviteRole) {
        console.log(`🔗 [Studio] Guest with invite link, redirecting to setup`);
        router.push(`/studio/setup/${sessionId}?role=${inviteRole}`);
      } else {
        // For others, require login
        const redirectUrl = `/studio/${sessionId}`;
        router.push(`/login?redirect=${encodeURIComponent(redirectUrl)}`);
      }
    }
  }, [user, userLoading, inviteRole, sessionId, router]);

  // ✅ FIX: Track if we've already handled the setup redirect to prevent redirect loops on refresh
  const [hasHandledSetupRedirect, setHasHandledSetupRedirect] = useState(false);

  // Redirect to setup if not coming from setup page (like Google Meet)
  useEffect(() => {
    if (!user || !sessionData?.session || hasHandledSetupRedirect) return;

    // If not coming from setup, redirect there
    if (!fromSetup) {
      const session = sessionData.session;

      // Determine which role to pass to setup
      let roleForSetup: 'guest' | 'producer' | 'host' | null = inviteRole;

      // Check if user is the host
      if (session.userId === user.id || session.userId === (user as any)._id) {
        roleForSetup = 'host';
      }
      // Check if user is already a participant
      else {
        const participant = session.participants?.find(
          (p: any) => p.userId === user.id || p.userId === (user as any)._id
        );
        if (participant) {
          roleForSetup = participant.role as 'guest' | 'producer' | 'host';
        } else if (!roleForSetup) {
          // Default to guest if no role found
          roleForSetup = 'guest';
        }
      }

      // Redirect to setup page (like Google Meet)
      console.log('🔄 [Studio] Not from setup - redirecting to setup page');
      const setupUrl = `/studio/setup/${sessionId}${roleForSetup ? `?role=${roleForSetup}` : ''}`;
      setHasHandledSetupRedirect(true);
      router.push(setupUrl);
      return;
    }

    // Mark as handled to prevent re-running on state changes
    setHasHandledSetupRedirect(true);

    // Coming from setup - determine role and render appropriate view
    const session = sessionData.session;

    // Check if user is the host (creator)
    if (session.userId === user.id || session.userId === (user as any)._id) {
      console.log('👑 [Studio] User is HOST (creator)');
      setUserRole('host');
      return;
    }

    // Check if user is already a participant
    const participant = session.participants?.find(
      (p: any) => p.userId === user.id || p.userId === (user as any)._id
    );

    if (participant) {
      console.log(`🎭 [Studio] User already has role: ${participant.role}`);
      setUserRole(participant.role);
      return;
    }

    // If they have an invite role, use it
    if (inviteRole) {
      console.log(`🔗 [Studio] User has invite role: ${inviteRole}`);
      setUserRole(inviteRole);
      return;
    }

    // Default: Anyone can join as guest (will be in waiting room)
    console.log('👤 [Studio] User joining as guest (waiting for approval)');
    setUserRole('guest');
  }, [user, sessionData, inviteRole, sessionId, router, fromSetup]);

  // Start recording session when user joins studio
  useEffect(() => {
    if (sessionId && userRole && fromSetup) {
      console.log('🎬 [Studio] Starting recording session:', sessionId);
      startSession(sessionId);
    }
  }, [sessionId, userRole, fromSetup, startSession]);

  // Require authentication
  if (userLoading || sessionLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-opus-dark-900">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-opus-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-400">Loading studio...</p>
        </div>
      </div>
    );
  }

  // Not logged in - show loading while redirecting
  if (!user) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-opus-dark-900">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-opus-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-400">Redirecting to login...</p>
        </div>
      </div>
    );
  }

  // Allow anyone to join - they'll be in waiting room if not authorized
  // Remove the access denied screen entirely

  // Render appropriate view based on user's role
  if (userRole === 'host') {
    return <HostView sessionId={sessionId} />;
  }

  if (userRole === 'producer') {
    return <ProducerView sessionId={sessionId} />;
  }

  if (userRole === 'guest') {
    return <GuestView sessionId={sessionId} />;
  }

  // Still determining role
  return (
    <div className="flex items-center justify-center min-h-screen bg-opus-dark-900">
      <div className="text-center">
        <div className="w-16 h-16 border-4 border-opus-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
        <p className="text-gray-400">Determining your role...</p>
      </div>
    </div>
  );
}
