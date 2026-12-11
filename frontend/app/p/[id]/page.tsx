import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProductPage } from '@/components/tape/money/ProductPage';

export const metadata: Metadata = { title: 'Buy | Cue', robots: { index: false, follow: false } };

/** /p/<id>: a creator's product or pay-per-view page (components/tape/money/ProductPage.tsx). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Suspense fallback={null}><ProductPage publicId={id} /></Suspense>;
}
