import type { Metadata } from 'next';
import { MemberWelcome } from '@/components/tape/money/MemberPage';

export const metadata: Metadata = { title: 'Welcome | Cue', robots: { index: false, follow: false } };

/** Back from Stripe after joining a membership: on to the member page this browser kept. */
export default async function Page({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const { c } = await searchParams;
  return <MemberWelcome creator={typeof c === 'string' ? c.slice(0, 32) : ''} />;
}
