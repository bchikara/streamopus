import type { Metadata } from 'next';
import { PurchaseThanks } from '@/components/tape/money/PurchasePage';

export const metadata: Metadata = { title: 'Thank you | Cue', robots: { index: false, follow: false } };

/** Back from Stripe after buying: on to the purchase this tab kept. */
export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const { p } = await searchParams;
  return <PurchaseThanks product={typeof p === 'string' ? p.slice(0, 32) : ''} />;
}
