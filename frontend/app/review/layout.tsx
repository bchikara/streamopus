import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** Review links are private to whoever holds them: never indexed, never sent as a referrer. */
export const metadata: Metadata = {
  title: 'Review · Cue',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function ReviewLayout({ children }: { children: ReactNode }) {
  return children;
}
