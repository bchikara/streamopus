import type { Metadata } from 'next';
import { PurchasePage } from '@/components/tape/money/PurchasePage';

export const metadata: Metadata = { title: 'Your purchase | Cue', robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** /buy/<key>: a buyer's own page (the key is the only way in). */
export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <PurchasePage purchaseKey={key} />;
}
