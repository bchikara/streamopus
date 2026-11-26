'use client';

import { use } from 'react';
import { MeetingPage } from '@/components/tape/library/meetings/MeetingPage';

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <MeetingPage id={id} />;
}
