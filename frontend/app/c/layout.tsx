import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

/** Camera links are private to whoever holds them: never indexed, never sent as a referrer. */
export const metadata: Metadata = {
  title: 'Phone camera · Cue',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function PhoneCameraLayout({ children }: { children: ReactNode }) {
  return children;
}
