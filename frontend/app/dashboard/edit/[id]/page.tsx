'use client';

import { use } from 'react';
import Link from 'next/link';
import { EditWorkspace } from '@/components/tape/edit/EditWorkspace';
import { tapeFontVars } from '@/components/tape/fonts';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { loadEdit, type Edit, type EditAccess, type EditSource, type PlacedSource } from '@/lib/edit/api';
import { LoadError } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { isReachable } from '@/lib/net/reachability';
import { LoadFailed } from '@/components/tape/states/LoadFailed';
import { ToolSkeleton } from '@/components/tape/states/Skeleton';

type Opened = { edit: Edit; source: EditSource; sources: PlacedSource[]; access: EditAccess };

/** Opens one edit; a failure says why in LoadError terms (no answer at all reads as offline). */
async function open(id: string): Promise<Opened> {
  const r = await loadEdit(id);
  if (r === 'missing') throw new LoadError('missing', 404);
  if (r === 'failed') throw new LoadError(isReachable() ? 'server' : 'offline');
  return r;
}

/**
 * Full-window editor for one edit of a take. Opens with the editor's shape
 * (components/tape/states), times out to Try again, and once open is never
 * re-loaded underneath the person editing.
 */
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useApiData<Opened>(`edit:${id}`, () => open(id), { refreshOnReconnect: false, timeoutMs: 20_000 });
  const missing = q.error?.kind === 'missing';
  return (
    <div className={`${tapeFontVars} font-tape antialiased`}>
      {!q.data && !q.error && <ToolSkeleton label="Opening the editor" />}
      {!q.data && q.error && (
        <div className="mx-auto max-w-[640px] px-5 py-16">
          {missing ? (
            <>
              <p className="text-[17px] font-medium">This edit isn’t here any more.</p>
              <p className="mt-1 text-[15px] text-[#6B6F76]">It may have been deleted.</p>
            </>
          ) : <LoadFailed error={q.error} what="this edit" onRetry={q.retry} />}
          <Link href="/dashboard/library" className={`mt-4 ${BTN_SECONDARY}`}>Back to the Library</Link>
        </div>
      )}
      {q.data && <EditWorkspace key={q.data.edit.id} edit={q.data.edit} source={q.data.source} sources={q.data.sources} access={q.data.access} />}
    </div>
  );
}
