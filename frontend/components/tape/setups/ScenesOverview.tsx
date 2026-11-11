'use client';

import Link from 'next/link';
import { Pencil } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import type { Setup } from './api';

/** The setup's scenes at a glance; any of them opens the full-screen editor. */

const TILES: StageTile[] = [
  { key: 'host', name: 'Host', stream: null, cameraOn: false, host: true },
  { key: 'g1', name: 'Guest 1', stream: null, cameraOn: false },
];
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function ScenesOverview({ setup }: { setup: Setup }) {
  const edit = `/dashboard/setups/${setup.id}/scenes`;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[15px] text-[#4A4E55]">{setup.scenes.length} scene{setup.scenes.length === 1 ? '' : 's'}. Switch between them from the studio while you’re live.</p>
        <Link href={edit} className={`ml-auto flex items-center gap-1.5 rounded-full bg-black px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-[#2B2E33] ${FOCUS}`}><Pencil size={15} /> Open scene editor</Link>
      </div>
      <ul className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {setup.scenes.map((s) => (
          <li key={s.id}>
            <Link href={`${edit}?scene=${s.id}`} className={`block rounded-[16px] border border-[#E3E5E8] p-2 hover:border-black ${FOCUS}`}>
              <div className="pointer-events-none overflow-hidden rounded-[10px]"><SceneRenderer tiles={TILES} scene={s} mode="edit" asset={assetUrl} /></div>
              <p className="mt-2 px-1 pb-1 text-[15px] font-medium">{s.name} <span className="text-[13px] font-normal text-[#6B6F76]">· {s.layers.length} source{s.layers.length === 1 ? '' : 's'}</span></p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
