'use client';

import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { FOCUS } from '../ui';

/**
 * A team requires two-step sign-in and this person has not turned it on
 * (backend services/teamRules.ts): one calm line under the app bar, like
 * GitHub's org banner, with the one thing to do. Not a blocking screen: their
 * own workspace keeps working; only the team's work waits.
 */
export function TwoStepRequiredNote() {
  const { user } = useUserProfile();
  const t = user?.twoStep;
  if (!t || t.enabled || !t.requiredBy.length) return null;
  const names = t.requiredBy.map((w) => w.name).join(', ');
  return (
    <div role="status" className="border-b border-[#E3E5E8] bg-[#F6F7F8]" data-testid="two-step-required-note">
      <p className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 text-[14px] sm:px-8">
        <ShieldCheck size={16} aria-hidden className="shrink-0" />
        {names} {t.requiredBy.length === 1 ? 'requires' : 'require'} two-step sign-in. Turn it on to open {t.requiredBy.length === 1 ? 'its' : 'their'} work.
        <Link href="/dashboard/settings?s=security" className={`font-semibold underline ${FOCUS}`}>Set up two-step</Link>
      </p>
    </div>
  );
}
