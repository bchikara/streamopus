import type { Metadata } from 'next';
import { MadeWithLanding } from '@/components/tape/growth/MadeWithLanding';

export const metadata: Metadata = { title: 'Made with Cue', description: 'Record with guests, get clips and posts made for you, and publish everywhere. Free to start.' };

export default function Page() {
  return <MadeWithLanding />;
}
