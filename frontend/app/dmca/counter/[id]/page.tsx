import type { Metadata } from 'next';
import { CounterNotice } from '@/components/tape/trust/CounterNotice';

export const metadata: Metadata = { title: 'Counter-notice: Cue', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CounterNotice id={id} />;
}
