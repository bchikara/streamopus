'use client';

import { use, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { tapeFontVars } from '@/components/tape/fonts';
import { ToolSkeleton } from '@/components/tape/states/Skeleton';
import { listEdits } from '@/lib/edit/api';
import { isObjectId, oldEditorTarget } from '@/lib/nav/oldRoutes';

/**
 * The old editor address (/editor/<recordingId>). It opens the take's newest
 * edit in the editor, or the take's Library page when it has none (Edit there
 * makes one). Mapping: lib/nav/oldRoutes.ts.
 */
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  useEffect(() => {
    let live = true;
    void (async () => {
      const edits = isObjectId(id) ? await listEdits(id) : null;
      if (live) router.replace(oldEditorTarget(id, edits));
    })();
    return () => { live = false; };
  }, [id, router]);
  return <div className={`${tapeFontVars} font-tape antialiased`}><ToolSkeleton label="Opening the editor" /></div>;
}
