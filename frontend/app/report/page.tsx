import type { Metadata } from 'next';
import { LinkReport } from '@/components/tape/trust/LinkReport';

export const metadata: Metadata = { title: 'Report content: Cue', robots: { index: false } };

export default async function Page({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  const q = await searchParams;
  return <LinkReport initialUrl={typeof q.url === 'string' ? q.url.slice(0, 2048) : ''} />;
}
