import type { Metadata } from 'next';
import { PricingPage } from '@/components/tape/PricingPage';

export const metadata: Metadata = {
  title: 'Pricing: Cue',
  description: 'Start free. Creator $29 a month, Pro $79 a month, Enterprise from $299. Paid plans include a 14-day free trial and a 30-day refund.',
};

export default function Pricing() {
  return <PricingPage />;
}
