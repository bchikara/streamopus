'use client';

import { use } from 'react';
import { VoiceConsent } from '@/components/tape/voices/VoiceConsent';

/** The voice consent link (7 days, once): the voice's owner, signed in, says the consent sentence. */
export default function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  return <VoiceConsent token={token} />;
}
