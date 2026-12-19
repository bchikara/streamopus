'use client';

import { use } from 'react';
import { RecapPage } from '@/components/tape/recap/RecapPage';

/** The recap after a show: the host lands here from End (components/studio/StudioControlBar.tsx). */
export default function Page({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);
  return <RecapPage sessionId={sessionId} />;
}
