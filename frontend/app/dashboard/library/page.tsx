import { Suspense } from 'react';
import { LibraryPage } from '@/components/tape/library/LibraryPage';

export default function Page() {
  return <Suspense fallback={null}><LibraryPage /></Suspense>;
}
