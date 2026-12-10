import type { Metadata } from 'next';
import { DmcaForm } from '@/components/tape/trust/DmcaForm';

export const metadata: Metadata = { title: 'Copyright notice: Cue', description: 'Send Cue a copyright (DMCA) notice.' };

export default async function Page({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  const q = await searchParams;
  return <DmcaForm initialUrl={typeof q.url === 'string' ? q.url.slice(0, 2048) : ''} />;
}
