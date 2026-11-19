'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { EditWorkspace } from '@/components/tape/edit/EditWorkspace';
import { tapeFontVars } from '@/components/tape/fonts';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { loadEdit, type Edit, type EditSource } from '@/lib/edit/api';

/** Full-window editor for one edit of a take. */
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<{ edit: Edit; source: EditSource } | 'missing' | 'failed' | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true;
    setData(null);
    void loadEdit(id).then((r) => { if (alive) setData(r); });
    return () => { alive = false; };
  }, [id, round]);
  return (
    <div className={`${tapeFontVars} font-tape antialiased`}>
      {data === null && <div className="fixed inset-0 animate-pulse bg-[#ECEDEF]" aria-busy="true" aria-label="Opening the editor" />}
      {data === 'missing' && <p className="p-10 text-[15px]">This edit doesn’t exist any more. <Link href="/dashboard/library" className="underline">Back to the Library</Link></p>}
      {data === 'failed' && (
        <div className="p-10">
          <p role="alert" className="text-[15px]">The edit didn’t open. Check your connection and try again.</p>
          <button type="button" onClick={() => setRound((n) => n + 1)} className={`${BTN_SECONDARY} mt-3`}>Try again</button>
        </div>
      )}
      {data && data !== 'missing' && data !== 'failed' && <EditWorkspace key={data.edit.id} edit={data.edit} source={data.source} />}
    </div>
  );
}
