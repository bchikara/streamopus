'use client';

import { SocketProvider } from '@/contexts/SocketContext';
import { StudioProvider } from '@/contexts/StudioContext';

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return (
    <SocketProvider>
      <StudioProvider>
        {children}
      </StudioProvider>
    </SocketProvider>
  );
}
