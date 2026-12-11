'use client';

import Link from 'next/link';
import { useApiData } from '@/lib/net/useApiData';
import { SEGMENT, SEGMENTED } from '../ui';
import { loadTiers, type TierView } from '@/lib/money/api';
import type { WebinarSettings } from './api';

/**
 * Who can watch, beside Free / Paid (YouTube's members-only videos, Patreon's
 * "who can see this"): Everyone, or Members, then which tiers (none ticked =
 * every tier). With no tiers yet it links to Settings > Tips and members
 * instead of offering a choice that cannot save.
 */

export interface MembersDraft { membersOnly: boolean; memberTierIds: string[] }

export const membersDraftOf = (m: WebinarSettings['members']): MembersDraft => ({ membersOnly: m?.only ?? false, memberTierIds: m?.tierIds ?? [] });

export function membersPatchOf(d: MembersDraft, live: string[] | null): { members?: { only: boolean; tierIds: string[] } } {
  if (!d.membersOnly) return { members: { only: false, tierIds: [] } };
  return { members: { only: true, tierIds: d.memberTierIds.filter((id) => !live || live.includes(id)) } };
}

export function useLiveTiers(): TierView[] | null {
  const { data } = useApiData<TierView[]>('money-tiers', () => loadTiers());
  return data ? data.filter((t) => !t.archived) : null;
}

export function MembersOnlyRow({ d, set, tiers }: { d: MembersDraft; set: (p: Partial<MembersDraft>) => void; tiers: TierView[] | null }) {
  const none = tiers !== null && tiers.length === 0;
  const toggle = (id: string, on: boolean) => set({ memberTierIds: on ? [...d.memberTierIds, id] : d.memberTierIds.filter((x) => x !== id) });
  return (
    <div className="space-y-3 p-4 sm:p-5">
      <p className="text-[15px] font-semibold">Who can watch</p>
      <div role="radiogroup" aria-label="Who can watch" className={`${SEGMENTED} w-fit`}>
        <button type="button" role="radio" aria-checked={!d.membersOnly} onClick={() => set({ membersOnly: false })} className={SEGMENT}>Everyone who registers</button>
        <button type="button" role="radio" aria-checked={d.membersOnly} disabled={none && !d.membersOnly} onClick={() => set({ membersOnly: true })} className={`${SEGMENT} disabled:cursor-not-allowed disabled:opacity-50`}>Members only</button>
      </div>
      {none && <p className="text-[14px] text-[#4A4E55]">Add a membership tier first in <Link href="/dashboard/settings?s=money" className="font-medium text-black underline underline-offset-2">Settings &gt; Tips and members</Link>.</p>}
      {d.membersOnly && tiers && tiers.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-[14px] text-[#4A4E55]">Tiers that open it (none ticked = every tier)</legend>
          {tiers.map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-[14px]">
              <input type="checkbox" checked={d.memberTierIds.includes(t.id)} onChange={(e) => toggle(t.id, e.target.checked)} className="h-4 w-4 accent-black" /> {t.name} ({t.priceText} a month)
            </label>
          ))}
          <p className="pt-1 text-[13px] text-[#6B6F76]">Members open it and its replay from their member page; registration is closed to everyone else. Access ends when a membership does.</p>
        </fieldset>
      )}
    </div>
  );
}
