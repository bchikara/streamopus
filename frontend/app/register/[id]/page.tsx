import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RegisterPage } from '@/components/tape/webinar/RegisterPage';

export const metadata: Metadata = { title: 'Register | Cue', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Suspense fallback={null}><RegisterPage publicId={id} /></Suspense>;
}
