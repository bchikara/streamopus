import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ToolsPage } from '@/components/tape/tools/ToolsPage';

export const metadata: Metadata = { title: 'Tools: Cue' };

export default function Page() {
  return <Suspense fallback={null}><ToolsPage /></Suspense>;
}
