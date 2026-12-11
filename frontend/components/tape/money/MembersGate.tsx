'use client';

import { Lock } from 'lucide-react';
import { BRAND_BUTTON } from '../webinar/EventShell';
import type { MemberGate } from '../webinar/api';
import { MemberLinkForm } from './MemberLinkForm';

/**
 * A members-only show's page in place of the form (YouTube's "Join to watch"
 * on members-only videos): which tiers open it and their prices, Join on the
 * host's page, and for members their own link by email. Members open the
 * show from their member page, never by typing an address here.
 */
export function MembersGate({ gate, publicId, host }: { gate: MemberGate; publicId: string; host: string }) {
  return (
    <section aria-label="Members only" className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6" data-members-gate>
      <p className="flex items-center gap-2 text-[17px] font-semibold"><Lock size={17} aria-hidden /> For {host}&apos;s members</p>
      {gate.tiers.length > 0 && (
        <ul className="space-y-1 text-[15px]">
          {gate.tiers.map((t) => <li key={t.id}><span className="font-medium">{t.name}</span> · {t.priceText} a month</li>)}
        </ul>
      )}
      {gate.joinPublicId
        ? <a href={`/tip/${encodeURIComponent(gate.joinPublicId)}#members`} className={BRAND_BUTTON}>Join to watch</a>
        : <p className="text-[15px] text-[#4A4E55]">New members are not being taken right now.</p>}
      <MemberLinkForm where={{ webinar: publicId }} />
    </section>
  );
}
