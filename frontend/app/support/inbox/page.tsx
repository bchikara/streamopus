import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SupportInbox } from '@/components/tape/support/SupportInbox';

export const metadata: Metadata = { title: 'Support inbox: Cue', robots: { index: false } };

export default function Page() {
  return <Suspense fallback={null}><SupportInbox /></Suspense>;
}
