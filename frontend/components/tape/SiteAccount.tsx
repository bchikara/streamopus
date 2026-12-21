'use client';

import Link from 'next/link';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useSignupHref } from './useSignupHref';

/**
 * The public pages' account corner (landing, pricing, help, status...). Pattern
 * from Linear's, Notion's and Vercel's marketing sites: a signed-in visitor sees
 * one way back into the app ("Open Cue") instead of Sign in / Start free trial; a
 * signed-out one sees the sign-up pair. While the profile is still loading the
 * corner stays empty (same width), so neither pair flashes the wrong way.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';
const PILL = `rounded-full border-2 border-black bg-[#C7F000] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] ${FOCUS}`;

type Who = 'loading' | 'in' | 'out';

function useWho(): Who {
  const { user, loading } = useUserProfile();
  if (user) return 'in';
  return loading ? 'loading' : 'out';
}

/** Top-right of SiteNav. */
export function SiteNavAccount() {
  const who = useWho();
  const signup = useSignupHref();
  if (who === 'loading') return <div aria-hidden className="h-[46px] w-[180px] shrink-0 sm:h-[52px]" />;
  if (who === 'in') {
    return (
      <div className="flex shrink-0 items-center gap-7 whitespace-nowrap text-[15px] sm:text-[16px]">
        <Link href="/dashboard" data-testid="site-open-app" className={`px-5 py-2.5 sm:px-6 sm:py-3 ${PILL}`}>Open Cue</Link>
      </div>
    );
  }
  return (
    // Sign in stays on phones too (Linear and Notion keep "Log in" beside the main button): the page has no other way back in.
    <div className="flex shrink-0 items-center gap-5 whitespace-nowrap text-[15px] sm:gap-7 sm:text-[16px]">
      <Link href="/signin" className={`rounded text-[#4A4E55] transition-colors hover:text-black ${FOCUS}`}>Sign in</Link>
      <Link href={signup} className={`px-5 py-2.5 sm:px-6 sm:py-3 ${PILL}`}>Start free trial</Link>
    </div>
  );
}

/** The footer's one call to action. */
export function SiteFooterAction() {
  const who = useWho();
  const signup = useSignupHref();
  if (who === 'loading') return <div aria-hidden className="mt-8 h-[52px]" />;
  return (
    <Link href={who === 'in' ? '/dashboard' : signup} className={`mt-8 inline-block px-6 py-3 text-[16px] ${PILL}`}>
      {who === 'in' ? 'Open Cue' : 'Start free trial'}
    </Link>
  );
}
