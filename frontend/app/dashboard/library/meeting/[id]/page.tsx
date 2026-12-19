'use client';

import { Suspense, use } from 'react';
import { MeetingPage } from '@/components/tape/library/meetings/MeetingPage';

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <Suspense fallback={null}><MeetingPage id={id} /></Suspense>;
}
