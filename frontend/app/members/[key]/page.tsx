import type { Metadata } from 'next';
import { MemberPage } from '@/components/tape/money/MemberPage';

export const metadata: Metadata = { title: 'Your membership | Cue', robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** /members/<key>: a member's own page (the key is the only way in). */
export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <MemberPage memberKey={key} />;
}
