import type { Metadata } from 'next';
import { ConfirmReplyEmail } from '@/components/tape/access/ConfirmReplyEmail';

export const metadata: Metadata = { title: 'Stop these emails | Cue', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ConfirmReplyEmail token={token} mode="stop" />;
}
