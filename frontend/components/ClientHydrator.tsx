'use client';

import { ReactNode, useEffect, useState } from 'react';

interface ClientHydratorProps {
  children: ReactNode;
  /**
   * Optional loading component to show while hydrating
   */
  fallback?: ReactNode;
  /**
   * Show a minimal loader by default
   */
  showLoader?: boolean;
}

/**
 * Client-side Hydrator wrapper for preventing hydration mismatches
 *
 * Wraps the application children and ensures they only render after
 * client-side hydration is complete.
 */
export default function ClientHydrator({
  children,
  fallback,
  showLoader = true
}: ClientHydratorProps) {
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    // Mark as hydrated on the client
    setIsHydrated(true);
  }, []);

  // Show fallback or loader while hydrating
  if (!isHydrated) {
    if (fallback) {
      return <>{fallback}</>;
    }

    if (showLoader) {
      return (
        <div className="fixed inset-0 bg-opus-dark-900 flex items-center justify-center z-50">
          <div className="text-center">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center glow shadow-2xl mx-auto mb-4 animate-pulse">
              <svg className="w-9 h-9 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
              </svg>
            </div>
            <p className="text-gray-400 text-sm">Loading...</p>
          </div>
        </div>
      );
    }

    return null;
  }

  return <>{children}</>;
}
