'use client';

import { ReactNode } from 'react';
import { AuthProvider } from '@/contexts/auth';
import { ToastProvider } from '@/contexts/ToastContext';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { UserProfileProvider } from '@/contexts/UserProfileContext';
import { SessionProvider } from '@/contexts/SessionContext';
import { ProjectProvider } from '@/contexts/ProjectContext';
import { SocketProvider } from '@/contexts/SocketContext';
import { MediaSettingsProvider } from '@/contexts/MediaSettingsContext';
import { ChatProvider } from '@/contexts/ChatContext';
import { RecordingProvider } from '@/contexts/RecordingContext';
import { ApolloClientProvider } from '@/lib/apollo/apollo-provider';
import ClientHydrator from './ClientHydrator';
import { MotionPreference } from './MotionPreference';

interface RootProviderProps {
  children: ReactNode;
}

/**
 * Root Provider component that wraps all app providers
 *
 * Combines:
 * - Apollo Client Provider (for GraphQL)
 * - LanguageProvider (for internationalization)
 * - ToastProvider (for notifications)
 * - AuthProvider (for authentication state)
 * - UserProfileProvider (for user profile management)
 * - SessionProvider (for session management)
 * - ProjectProvider (for project/recording/edit management)
 * - SocketProvider (for WebSocket real-time updates)
 * - MediaSettingsProvider (for media device and background settings)
 * - RecordingProvider (for recording state and upload queue)
 * - ClientHydrator (for preventing hydration mismatches)
 */
export default function RootProvider({ children }: RootProviderProps) {
  return (
    <ClientHydrator showLoader={false}>
      <ApolloClientProvider>
        <LanguageProvider>
          <ToastProvider>
            <AuthProvider>
              <UserProfileProvider>
                <SessionProvider>
                  <ProjectProvider>
                    <SocketProvider>
                      <MediaSettingsProvider>
                        <RecordingProvider>
                          <ChatProvider>
                            <MotionPreference>{children}</MotionPreference>
                          </ChatProvider>
                        </RecordingProvider>
                      </MediaSettingsProvider>
                    </SocketProvider>
                  </ProjectProvider>
                </SessionProvider>
              </UserProfileProvider>
            </AuthProvider>
          </ToastProvider>
        </LanguageProvider>
      </ApolloClientProvider>
    </ClientHydrator>
  );
}
