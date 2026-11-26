'use client';

import { useState, type ReactNode } from 'react';
import { Library } from 'lucide-react';
import type { Asset, AssetKind } from '@/lib/assets/library';
import { FOCUS } from '../../ui';
import { LibraryPicker } from './LibraryPicker';

/**
 * The "From your library" button a picker shows next to its upload button, opening the shared library grid
 * (LibraryPicker). `use` turns the chosen file into what the picker stores; it answers a reason when it
 * cannot, shown in the dialog.
 */

const LOOK = `inline-flex w-full items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;

export function FromLibrary({ want, use, label = 'From your library', className = LOOK, children }: {
  want: AssetKind | 'any'; use: (a: Asset) => Promise<string | null>; label?: string; className?: string; children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className} data-testid="from-library">
        {children ?? <><Library size={14} aria-hidden /> {label}</>}
      </button>
      <LibraryPicker open={open} want={want} onClose={() => setOpen(false)} onPick={use} />
    </>
  );
}
