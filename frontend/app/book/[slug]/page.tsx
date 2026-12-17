import type { Metadata } from 'next';
import { BookingPublicPage } from '@/components/tape/booking/BookingPublicPage';

export const metadata: Metadata = { title: 'Book a time | Cue', robots: { index: false, follow: false } };

/** /book/<slug>: a show's guest booking page (components/tape/booking/BookingPublicPage.tsx). */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <BookingPublicPage slug={slug} />;
}
