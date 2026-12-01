import type { Metadata } from 'next';
import { DevelopersPage } from '@/components/tape/DevelopersPage';

export const metadata: Metadata = { title: 'API: Cue', description: 'The Cue API: keys, errors, pages, rate limits, webhooks and every endpoint.' };

export default function Developers() {
  return <DevelopersPage />;
}
