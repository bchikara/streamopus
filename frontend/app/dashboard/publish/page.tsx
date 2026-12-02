import { Suspense } from 'react';
import { PublishPage } from '@/components/tape/publish/PublishPage';

export default function Page() {
  return <Suspense fallback={null}><PublishPage /></Suspense>;
}
