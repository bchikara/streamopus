import { Suspense } from 'react';
import { SetupsPage } from '@/components/tape/setups/SetupsPage';

export default function Page() {
  return <Suspense fallback={null}><SetupsPage /></Suspense>;
}
