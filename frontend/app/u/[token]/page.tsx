'use client';

import { use } from 'react';
import { PhoneUpload } from '@/components/tape/phone/PhoneUpload';

/** "From your phone": the page behind the QR code in Add recordings (no account needed, 30 minutes). */
export default function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  return <PhoneUpload token={token} />;
}
