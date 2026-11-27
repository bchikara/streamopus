'use client';

import { AlertTriangle } from 'lucide-react';
import { BTN_PRIMARY } from '@/components/tape/ui';

/** Matches cue/Modal's exit transition (see components/cue/overlay.ts). Used to
 *  defer state teardown that would otherwise unmount a modal mid-animation. */
export const MODAL_EXIT_MS = 250;

export type StudioRole = 'host' | 'guest' | 'producer';

export function JoinFailed({ error }: { error: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-white px-6 text-black">
      <div className="w-full max-w-md rounded-[24px] border-2 border-black bg-white p-8 text-center shadow-[0_6px_0_0_#000]">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-[#FFF1EE]">
          <AlertTriangle className="h-6 w-6 text-[#C42A14]" />
        </div>
        <p className="mb-1 text-[17px] font-semibold">Couldn&apos;t join the studio</p>
        <p className="mb-6 break-words text-[15px] text-[#4A4E55]">{error}</p>
        <button type="button" onClick={() => window.location.reload()} className={BTN_PRIMARY}>Try again</button>
      </div>
    </div>
  );
}

/** The stage with nobody on it (a producer before the host is back): say so instead of a blank box. */
export function EmptyStage() {
  return (
    <div className="grid h-full w-full place-items-center rounded-[20px] bg-[#111] px-6 text-center text-white">
      <div className="max-w-sm">
        <p className="font-tape-display text-[20px] font-medium">Nobody is on stage</p>
        <p className="mt-1.5 text-[14px] text-[#C9CDD2]">The host is on stage once they join. Bring guests on from backstage below.</p>
      </div>
    </div>
  );
}
