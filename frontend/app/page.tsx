import type { Metadata } from 'next';
import { TapeLanding } from '@/components/tape/TapeLanding';

// Cue landing, direction "The Tape" (2026-11-10). The previous dark landing
// lives at /preview/dark.

const TITLE = 'Cue: record one conversation, leave with a week of posts';
const DESCRIPTION =
  'Cue is a recording studio that does the cutting too. Record guests in full quality, go live everywhere, and get the best moments back as captioned clips, ready to schedule.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website', siteName: 'Cue' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
};

export default function Home() {
  return <TapeLanding />;
}
