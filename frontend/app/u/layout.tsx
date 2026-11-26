import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

/** Upload links are private to whoever holds them: never indexed, never sent as a referrer. */
export const metadata: Metadata = {
  title: 'Send to Cue',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function PhoneUploadLayout({ children }: { children: ReactNode }) {
  return children;
}
