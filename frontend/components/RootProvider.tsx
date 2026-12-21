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
import ClientHydrator from './ClientHydrator';
import { MotionPreference } from './MotionPreference';
import { ConnectionBanner } from './tape/states/ConnectionBanner';
import { TakeFinishing } from './tape/uploadTray/TakeFinishing';
import { SegmentScroll } from './tape/SegmentScroll';

interface RootProviderProps {
  children: ReactNode;
}

/**
 * Root Provider component that wraps all app providers
 *
 * Combines:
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
 * - TakeFinishing: take uploads this device still holds finish on every route (lib/recording/backgroundResume.ts)
 */
export default function RootProvider({ children }: RootProviderProps) {
  return (
    <ClientHydrator showLoader={false}>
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
                            <MotionPreference>{children}<ConnectionBanner /><TakeFinishing /><SegmentScroll /></MotionPreference>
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
    </ClientHydrator>
  );
}
