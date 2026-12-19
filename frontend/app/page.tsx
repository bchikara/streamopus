import type { Metadata } from 'next';
import { TapeLanding } from '@/components/tape/TapeLanding';

// Cue landing, direction "The Tape" (2026-11-10; refreshed 2026-12-10 with the
// written promises and the growth section, prod-landing-retheme).

const TITLE = 'Cue: record one conversation, leave with a week of posts';
const DESCRIPTION =
  'Cue is a recording studio that does the cutting too. Record guests in full quality with crash-safe local recording, go live, and get captioned clips and drafted posts back for your OK. Cancel in one step.';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: '/' },
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website', siteName: 'Cue', url: '/' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
};

export default function Home() {
  return <TapeLanding />;
}
