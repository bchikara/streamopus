import type { Metadata } from 'next';
import { ConnectGuideIndex } from '@/components/tape/help/ConnectHelpPages';

export const metadata: Metadata = { title: 'How to connect: Cue', description: 'Step by step for every account and service you connect to Cue, with the usual errors and their fixes.' };

export default function Page() {
  return <ConnectGuideIndex />;
}
