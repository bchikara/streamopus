'use client';

import { use } from 'react';
import { EngagementPage } from '@/components/tape/engagement/EngagementPage';

/** One session's engagement report (components/tape/engagement). */
export default function Page({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);
  return <EngagementPage sessionId={sessionId} />;
}
