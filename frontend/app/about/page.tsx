import type { Metadata } from 'next';
import { AboutPage } from '@/components/tape/AboutPage';

export const metadata: Metadata = { title: 'About: Cue', description: 'Why Cue exists, what it holds itself to, and where the product is today.' };

export default function About() {
  return <AboutPage />;
}
