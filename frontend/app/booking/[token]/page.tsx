import type { Metadata } from 'next';
import { ManageBooking } from '@/components/tape/booking/ManageBooking';

export const metadata: Metadata = { title: 'Your booking | Cue', robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** /booking/<token>: a guest's own booking (the token from their email is the only way in). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ManageBooking token={token} />;
}
