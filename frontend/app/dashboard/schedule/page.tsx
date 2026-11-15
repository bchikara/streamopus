import { Suspense } from 'react';
import { SchedulePage } from '@/components/tape/schedule/SchedulePage';

export default function Page() {
  return <Suspense fallback={null}><SchedulePage /></Suspense>;
}
