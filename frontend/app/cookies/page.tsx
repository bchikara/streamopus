import type { Metadata } from 'next';
import { LegalPage } from '@/components/tape/LegalPage';
import { COOKIES, COOKIES_SUMMARY } from '@/components/tape/legal-content';

export const metadata: Metadata = { title: 'Cookie policy: Cue', description: 'Cue uses two sign-in cookies and no advertising or tracking cookies.' };

export default function Cookies() {
  return <LegalPage title="Cookie policy" summary={COOKIES_SUMMARY} sections={COOKIES} />;
}
