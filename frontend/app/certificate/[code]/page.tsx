import type { Metadata } from 'next';
import { CertificateVerify } from '@/components/tape/webinar/CertificateVerify';

export const metadata: Metadata = { title: 'Certificate check | Cue', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <CertificateVerify code={decodeURIComponent(code)} />;
}
