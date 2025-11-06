'use client';

/**
 * Session Layout
 *
 * Provides ResilientStudioProvider and resilience features to all session pages
 */

import { use } from 'react';
import { ResilientStudioProvider } from '@/contexts/ResilientStudioContext';
import { ResilientSessionWrapper } from './ResilientSessionWrapper';

interface SessionLayoutProps {
  children: React.ReactNode;
  params: Promise<{
    sessionId: string;
  }>;
}

export default function SessionLayout({ children, params }: SessionLayoutProps) {
  const { sessionId } = use(params);

  return (
    <ResilientStudioProvider>
      <ResilientSessionWrapper sessionId={sessionId}>
        {children}
      </ResilientSessionWrapper>
    </ResilientStudioProvider>
  );
}
