'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, Pencil, Radio, Users, X } from 'lucide-react';
import { listSetups, PLATFORM_NAME, type Platform, type Setup } from '../setups/api';
import { LoadError } from '@/lib/net/loadError';
import { isReachable } from '@/lib/net/reachability';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { useStartLive } from './useStartLive';
import { CARD_PICK } from '../ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';

/**
 * Go live starts from a setup, the way streamers already work: OBS and
 * Streamlabs users build scenes first and press Go live from them (picked for
 * "speed to the first stream"); Restream's New Stream asks where you stream
 * from before anything else. Two ways in: straight to the Go live dialog
 * (solo, the setup's destinations ready), or into the room first to bring
 * guests on (StreamYard's "enter studio, then Go live"). The setup used last
 * comes first (Streamlabs and Restream reopen on your last settings). Each
 * setup has an "Edit scenes" link for a last fix before the show (owner,
 * 2026-11-15); research found no product that makes editing a step of going
 * live, so it is a link, and the editor's own Go live carries on from there.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

function where(s: Setup): string {
  if (!s.destinations.length) return 'No destinations yet: you add them in the next step';
  const names = Array.from(new Set(s.destinations.map((d) => d.label || PLATFORM_NAME[d.platform as Platform] || d.platform)));
  return `To ${names.join(', ')}`;
}

export function GoLiveSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [setups, setSetups] = useState<Setup[] | null>(null);
  const [pick, setPick] = useState<string>('');
  const { start, busy } = useStartLive();

  // Kept in a ref: the home page re-renders often (every moment while takes are saving) and hands a
  // new onClose each time. As an effect dependency that restarted the load on every render and threw
  // each answer away, so the list never appeared while uploads were running.
  const [failed, setFailed] = useState<LoadError | null>(null);
  const [round, setRound] = useState(0);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setFailed(null);
    void listSetups().then((list) => {
      if (!alive) return;
      // A failed load is not "no setups": say so, with Try again (going live with just a camera still works).
      if (!list) { setFailed(new LoadError(isReachable() ? 'server' : 'offline')); return; }
      const sorted = list.slice().sort((a, b) => +new Date(b.lastUsedAt ?? 0) - +new Date(a.lastUsedAt ?? 0) || Number(b.isDefault) - Number(a.isDefault));
      setSetups(sorted);
      setPick((p) => p || sorted[0]?.id || '');
    });
    return () => { alive = false; };
  }, [open, round]);

  const chosen = setups?.find((s) => s.id === pick);
  const lastUsed = setups?.find((s) => s.lastUsedAt)?.id;
  // Escape closes, Tab stays inside, focus returns to the Go live button (lib/a11y/useFocusScope).
  const panel = useFocusScope(open, () => close.current());
  const go = (live: boolean) => void start({ setupId: chosen?.id, name: chosen?.name, live });

  return (
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby="golive-title" aria-describedby="golive-desc" initial={{ y: 8 }} animate={{ y: 0 }} className="flex max-h-[90vh] w-full max-w-[520px] flex-col rounded-[24px] border-2 border-black bg-white shadow-[0_6px_0_0_#000]">
            <div className="flex items-start justify-between gap-3 px-6 pb-3 pt-5">
              <div>
                <h2 id="golive-title" className="font-tape-display text-[28px] font-medium leading-tight">Go live</h2>
                <p id="golive-desc" className="mt-1 text-[15px] text-[#4A4E55]">Pick the setup: its scenes and where it streams.</p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={18} aria-hidden /></button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-6">
              {setups === null && failed ? (
                <LoadFailed error={failed} what="your setups" onRetry={() => setRound((n) => n + 1)} compact className="my-2" />
              ) : setups === null ? (
                <RowsSkeleton label="Loading your setups" rows={3} frame={false} className="py-2" />
              ) : setups.length === 0 ? (
                <p className="rounded-[16px] bg-[#F6F7F8] p-4 text-[15px] text-[#4A4E55]">No setups yet. You can go live with just your camera, or <Link href="/dashboard/setups" className={`font-medium text-black underline underline-offset-2 ${FOCUS}`}>make a setup</Link> with scenes and destinations first.</p>
              ) : (
                <ul role="radiogroup" aria-label="Setup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} className="space-y-2">
                  {setups.map((s) => (
                    <li key={s.id} className="relative">
                      <button type="button" role="radio" aria-checked={pick === s.id} tabIndex={pick === s.id || (!setups.some((x) => x.id === pick) && s === setups[0]) ? 0 : -1} onClick={() => setPick(s.id)}
                        className={`flex w-full items-start gap-3 !p-3.5 !pr-32 text-left ${CARD_PICK}`}>
                        <span aria-hidden className={`mt-1 grid h-4 w-4 shrink-0 place-items-center rounded-full border-2 border-black ${pick === s.id ? 'bg-black' : ''}`}>{pick === s.id && <span className="h-1.5 w-1.5 rounded-full bg-[#C7F000]" />}</span>
                        <span className="min-w-0">
                          <span className="flex items-center gap-2 text-[16px] font-semibold">{s.name}{s.id === lastUsed ? <span className="rounded-full bg-[#C7F000] px-2 py-0.5 text-[11px] font-semibold">Last used</span> : s.isDefault && <span className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[11px] font-semibold ring-1 ring-[#E3E5E8]">Default</span>}</span>
                          <span className="mt-0.5 block text-[14px] text-[#4A4E55]">{s.scenes.length} scene{s.scenes.length === 1 ? '' : 's'} · {where(s)}</span>
                        </span>
                      </button>
                      <Link href={`/dashboard/setups/${s.id}/scenes`} onClick={onClose} className={`absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>
                        <Pencil size={13} aria-hidden /> Edit scenes<span className="sr-only"> of {s.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="mt-4 flex flex-col gap-2 border-t border-[#E3E5E8] px-6 py-4 sm:flex-row-reverse">
              <button type="button" onClick={() => go(true)} disabled={!!busy || setups === null} className={`flex flex-1 items-center justify-center gap-2 rounded-full border-2 border-black bg-[#C7F000] px-5 py-3 text-[15px] font-semibold shadow-[0_4px_0_0_#000] transition-transform active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] disabled:opacity-60 ${FOCUS}`}>
                {busy === 'live' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Radio size={16} aria-hidden />} Go live
              </button>
              <button type="button" onClick={() => go(false)} disabled={!!busy || setups === null} className={`flex flex-1 items-center justify-center gap-2 rounded-full border-[1.5px] border-black px-5 py-3 text-[15px] font-medium hover:bg-[#F6F7F8] disabled:opacity-60 ${FOCUS}`}>
                {busy === 'room' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Users size={16} aria-hidden />} Open the studio first
              </button>
            </div>
            <p className="-mt-2 px-6 pb-4 text-[13px] text-[#6B6F76]">Open the studio first to bring guests on before you start. Either way, you check your camera in the green room on the way in.</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
