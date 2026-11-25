import type { Metadata } from 'next';
import { RegisterPage } from '@/components/tape/webinar/RegisterPage';

export const metadata: Metadata = { title: 'Register | Cue', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RegisterPage publicId={id} />;
}
