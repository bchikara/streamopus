'use client';

import { use } from 'react';
import { SessionPage } from '@/components/tape/library/SessionPage';

export default function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params);
  return <SessionPage sessionKey={key} />;
}
