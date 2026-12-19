import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { StatusPage } from '@/components/tape/StatusPage';

export const metadata: Metadata = { title: 'Status: Cue', description: 'Whether Cue is working right now, and notices from the Cue team.' };

/** NEXT_PUBLIC_STATUS_PAGE_URL set (an outside status page such as Instatus or Better Stack): go there instead. */
export default function Status() {
  const external = process.env.NEXT_PUBLIC_STATUS_PAGE_URL;
  if (external && /^https:\/\//.test(external)) redirect(external);
  return <StatusPage />;
}
