'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { API_BASE_URL } from '@/lib/api-config';
import { CHOOSE_PLAN_HREF, STILL_WORKS } from '@/lib/billing/accessView';
import { PAYWALL_EVENT, watchFetchForPaywall, type Paywall } from '@/lib/billing/paywall';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui';

/**
 * The one upgrade dialog (lib/billing/paywall.ts raises it from every 402).
 * Mounted once, in the dashboard shell (app/dashboard/layout.tsx), which holds
 * the editor, Library, Publish and Settings. The studio says a refusal as one
 * calm line instead (hooks/useConsentGate.ts, LiveStreamPanel).
 *
 * Pattern (Loom's and Descript's upgrade prompts): it opens only when the
 * person pressed something the plan does not allow, never on its own; it
 * says the server's own sentence, then what still works (Descript keeps a
 * lapsed account's files readable and says so), then one main action,
 * "Choose a plan". Not now closes it and nothing else changes. Rejected: a
 * paywall on sign-in, a red error, or a button that silently does nothing.
 */

const TITLE: Record<Paywall['kind'], string> = {
  'read-only': 'Choose a plan to carry on',
  'plan-feature': 'Part of a higher plan',
  limit: 'You have used this plan\'s hours',
};

export function UpgradeDialog() {
  const [p, setP] = useState<Paywall | null>(null);
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<Paywall>).detail; if (d) setP(d); };
    window.addEventListener(PAYWALL_EVENT, on);
    const unwatch = watchFetchForPaywall(API_BASE_URL);
    return () => { window.removeEventListener(PAYWALL_EVENT, on); unwatch(); };
  }, []);
  const close = () => setP(null);
  return (
    <Modal open={p !== null} onClose={close} title={p ? TITLE[p.kind] : ''} maxWidth="max-w-md"
      footer={(
        <>
          <button type="button" onClick={close} className={BTN_SECONDARY}>Not now</button>
          <Link href={CHOOSE_PLAN_HREF} onClick={close} className={BTN_PRIMARY} data-testid="upgrade-choose-plan">Choose a plan</Link>
        </>
      )}>
      <div data-testid="upgrade-dialog">
        <p className="text-[15px] leading-relaxed text-black">{p?.message}</p>
        {p?.kind === 'read-only' && (
          <div className="mt-4 rounded-[14px] bg-[#F6F7F8] p-4">
            <p className="text-[13px] font-semibold text-[#4A4E55]">Still works without a plan</p>
            <ul className="mt-2 space-y-1.5 text-[14px]">
              {STILL_WORKS.map((s) => (
                <li key={s} className="flex items-center gap-2"><Check size={14} strokeWidth={3} aria-hidden="true" />{s}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
