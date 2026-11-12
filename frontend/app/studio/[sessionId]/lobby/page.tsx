'use client';

import { use, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { StudioLoading } from '@/components/studio/StudioLoading';

/** Old green-room links: the green room now lives at the studio's own address. */
export default function LobbyRedirect({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);
  const router = useRouter();
  useEffect(() => { router.replace(`/studio/${sessionId}`); }, [router, sessionId]);
  return <StudioLoading variant="lobby" label="Opening the green room" detail="One moment" />;
}
