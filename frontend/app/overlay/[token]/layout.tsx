import type { Metadata } from 'next';

/** Overlay links are secret: never indexed, and the address is never sent on as a referrer. */
export const metadata: Metadata = { title: 'Cue overlay', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function OverlayLayout({ children }: { children: React.ReactNode }) {
  return children;
}
