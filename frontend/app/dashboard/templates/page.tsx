import { Suspense } from 'react';
import { TemplatesPage } from '@/components/tape/templates/TemplatesPage';

export default function Page() {
  return <Suspense fallback={null}><TemplatesPage /></Suspense>;
}
