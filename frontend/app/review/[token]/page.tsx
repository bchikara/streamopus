'use client';

import { use } from 'react';
import { ReviewPage } from '@/components/tape/review/ReviewPage';

/** Public review page behind a share link (no account needed). */
export default function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  return <ReviewPage token={token} />;
}
