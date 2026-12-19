import type { Metadata } from 'next';
import { PricingPage } from '@/components/tape/PricingPage';

const TITLE = 'Pricing: Cue';
const DESCRIPTION = 'Start free, upgrade when you need more AI hours, streaming or storage. Cancel in one step, with a reminder before every renewal.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/pricing' },
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website', siteName: 'Cue', url: '/pricing' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
};

export default function Pricing() {
  return <PricingPage />;
}
