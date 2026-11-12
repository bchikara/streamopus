'use client';

import { use, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { SceneEditor } from '@/components/tape/setups/scenes/SceneEditor';
import { brandOf, listBrands, listSetups, type Setup } from '@/components/tape/setups/api';
import type { Brand } from '@/lib/stage/brand';
import { tapeFontVars } from '@/components/tape/fonts';

/** Full-screen scene workspace for one setup. */
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const scene = useSearchParams().get('scene') ?? undefined;
  const [setup, setSetup] = useState<Setup | null | 'missing'>(null);
  const [brands, setBrands] = useState<Brand[]>([]);
  useEffect(() => { void listSetups().then((l) => setSetup(l?.find((s) => s.id === id) ?? 'missing')); void listBrands().then(setBrands); }, [id]);
  return (
    <div className={`${tapeFontVars} font-tape antialiased`}>
      {setup === null && <div className="fixed inset-0 animate-pulse bg-[#ECEDEF]" aria-busy="true" aria-label="Opening the scene editor" />}
      {setup === 'missing' && <p className="p-10 text-[15px]">This setup doesn’t exist any more. <Link href="/dashboard/setups" className="underline">Back to setups</Link></p>}
      {setup && setup !== 'missing' && <SceneEditor setupId={setup.id} setupName={setup.name} initial={setup.scenes} firstScene={scene} rev={setup.scenesRev ?? 0} brand={brandOf(setup, brands)} />}
    </div>
  );
}
