import type { Metadata } from 'next';
import { LegalPage } from '@/components/tape/LegalPage';
import { PRIVACY, PRIVACY_SUMMARY } from '@/components/tape/legal-content';

export const metadata: Metadata = { title: 'Privacy policy: Cue', description: 'What Cue collects, why, and the choices you have over your recordings and account.' };

export default function Privacy() {
  return <LegalPage title="Privacy policy" summary={PRIVACY_SUMMARY} sections={PRIVACY} />;
}
