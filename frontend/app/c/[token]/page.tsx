'use client';

import { use } from 'react';
import { PhoneCameraPage } from '@/components/phoneCamera/PhoneCameraPage';

/** "Add phone camera" in the studio: the page behind the QR code (no account needed, single use). */
export default function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  return <PhoneCameraPage token={token} />;
}
