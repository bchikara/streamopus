import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CreatorPublicPage } from '@/components/tape/money/CreatorPublicPage';

export const metadata: Metadata = { title: 'Support | Cue', robots: { index: false, follow: false } };

/** /tip/<id>: a creator's tips and memberships page (components/tape/money/CreatorPublicPage.tsx). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Suspense fallback={null}><CreatorPublicPage publicId={id} /></Suspense>;
}
