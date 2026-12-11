'use client';

import { useState } from 'react';
import { Heart, Users } from 'lucide-react';
import { BTN_SECONDARY } from '../ui';
import type { MoneyLink } from '../webinar/api';
import { TipDialog, type TipSource } from './TipDialog';

/**
 * "Support the host" under the player on watch, replay and embed pages: a
 * Tip button (the dialog keeps the show playing) and, when the host has
 * memberships, Join on their page in a new tab. Quiet by design (YouTube's
 * Thanks and Join sit beside the video, never over it). Hidden entirely when
 * the host takes no money.
 */
export function SupportRow({ link, host, source, compact = false }: { link: MoneyLink | null | undefined; host: string; source?: TipSource; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!link || (!link.tips && !link.members)) return null;
  return (
    <section aria-label={`Support ${host}`} className={`flex flex-wrap items-center gap-2 ${compact ? '' : 'mt-4'}`}>
      {!compact && <p className="mr-1 text-[15px] text-[#2B2E33]">Enjoying the show? Support {host}.</p>}
      {link.tips && (
        <button type="button" onClick={() => setOpen(true)} className={BTN_SECONDARY} data-tip-button>
          <Heart size={15} aria-hidden /> Tip
        </button>
      )}
      {link.members && (
        <a href={`/tip/${encodeURIComponent(link.publicId)}#members`} target="_blank" rel="noreferrer" className={BTN_SECONDARY}>
          <Users size={15} aria-hidden /> Join
        </a>
      )}
      {link.tips && <TipDialog open={open} onClose={() => setOpen(false)} publicId={link.publicId} host={host} source={source} />}
    </section>
  );
}
