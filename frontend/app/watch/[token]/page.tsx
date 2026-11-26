import type { Metadata } from 'next';
import { WatchPage } from '@/components/tape/webinar/WatchPage';

export const metadata: Metadata = { title: 'Watch | Cue', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function Page({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ unsubscribe?: string }> }) {
  const [{ token }, q] = await Promise.all([params, searchParams]);
  return <WatchPage token={token} askUnsubscribe={q.unsubscribe === '1'} />;
}
