import type { Metadata } from 'next';
import { PricingPage } from '@/components/tape/PricingPage';

export const metadata: Metadata = {
  title: 'Pricing: Cue',
  description: 'Start free, upgrade when you need more AI hours, streaming or storage. Cancel in one step, with a reminder before every renewal.',
};

export default function Pricing() {
  return <PricingPage />;
}
