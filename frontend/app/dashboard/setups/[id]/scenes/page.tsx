'use client';

import { use, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { SceneEditor } from '@/components/tape/setups/scenes/SceneEditor';
import { brandOf, listBrands, type Setup } from '@/components/tape/setups/api';
import type { Brand } from '@/lib/stage/brand';
import { tapeFontVars } from '@/components/tape/fonts';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '@/components/tape/states/LoadFailed';
import { ToolSkeleton } from '@/components/tape/states/Skeleton';
import { BTN_SECONDARY } from '@/components/tape/ui';

/**
 * Full-screen scene workspace for one setup. Opens with the editor's shape
 * (components/tape/states), says "missing" only when the server says the
 * setup is gone, and offers Try again for anything else.
 */
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const scene = useSearchParams().get('scene') ?? undefined;
  const q = useApiData<Setup[]>(`scenes:${id}`, () => getData('/api/setups', (b) => (Array.isArray(b.setups) ? (b.setups as Setup[]) : undefined)));
  // Held once found: a later refresh (Cue back online) must not reset the editor under someone's hands.
  const [setup, setSetup] = useState<Setup | null>(null);
  const found = q.data?.find((s) => s.id === id);
  useEffect(() => { if (found) setSetup((cur) => cur ?? found); }, [found]);
  const [brands, setBrands] = useState<Brand[]>([]);
  useEffect(() => { void listBrands().then(setBrands); }, [id]);
  const missing = Boolean(q.data && !found && !setup);
  return (
    <div className={`${tapeFontVars} font-tape antialiased`}>
      {!setup && !missing && !q.error && <ToolSkeleton label="Opening the scene editor" />}
      {!setup && !missing && q.error && (
        <div className="fixed inset-0 overflow-y-auto bg-white text-black"><div className="mx-auto max-w-[640px] px-5 py-16">
          <LoadFailed error={q.error} what="this setup" onRetry={q.retry} />
          <Link href="/dashboard/setups" className={`mt-4 ${BTN_SECONDARY}`}>Back to setups</Link>
        </div></div>
      )}
      {missing && (
        <div className="fixed inset-0 overflow-y-auto bg-white text-black"><div className="mx-auto max-w-[640px] px-5 py-16">
          <p className="text-[17px] font-medium">This setup isn’t here any more.</p>
          <p className="mt-1 text-[15px] text-[#6B6F76]">It may have been deleted.</p>
          <Link href="/dashboard/setups" className={`mt-4 ${BTN_SECONDARY}`}>Back to setups</Link>
        </div></div>
      )}
      {setup && <SceneEditor setupId={setup.id} setupName={setup.name} initial={setup.scenes} firstScene={scene} rev={setup.scenesRev ?? 0} brand={brandOf(setup, brands)} />}
    </div>
  );
}
