import type { Metadata } from 'next';
import { LegalPage } from '@/components/tape/LegalPage';
import { TERMS, TERMS_SUMMARY } from '@/components/tape/legal-content';

export const metadata: Metadata = { title: 'Terms of service: Cue', description: 'The agreement between you and Cue, in plain language.' };

export default function Terms() {
  return <LegalPage title="Terms of service" summary={TERMS_SUMMARY} sections={TERMS} />;
}
