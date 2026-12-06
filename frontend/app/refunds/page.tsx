import type { Metadata } from 'next';
import { LegalPage } from '@/components/tape/LegalPage';
import { REFUNDS, REFUNDS_SUMMARY } from '@/components/tape/legal-refunds';

export const metadata: Metadata = { title: 'Refund policy: Cue', description: 'Cancelling, renewal reminders, refunds and what happens to your content, in plain language.' };

export default function Refunds() {
  return <LegalPage title="Refund policy" summary={REFUNDS_SUMMARY} sections={REFUNDS} />;
}
