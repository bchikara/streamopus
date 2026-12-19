import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminConsole } from '@/components/tape/admin/AdminConsole';

export const metadata: Metadata = { title: 'Admin: Cue', robots: { index: false } };

export default function Page() {
  return <Suspense fallback={null}><AdminConsole /></Suspense>;
}
