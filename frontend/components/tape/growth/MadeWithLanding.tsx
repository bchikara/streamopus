'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { SiteFooter, SiteNav } from '../SiteChrome';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui';
import { noteRefVisit } from '@/lib/growth/api';

/**
 * Where "Made with Cue", referral links and guest end screens land
 * (/made-with-cue?ref=<code>&via=badge|link|guest-end). Loom's and Riverside's
 * pattern: say what you just saw was made here, one benefit line, three
 * proof points, one main action. The visit is told to the API once, which
 * sets the first-touch referral cookie (30 days); the page itself stores
 * nothing. Sign-up keeps the code in its address, so a visitor who goes
 * straight to the form is credited too.
 */

const POINTS = [
  'Every guest recorded in their own browser, at full quality, even on a bad connection.',
  'AI finds the moments worth posting and cuts them for each platform.',
  'Publish to YouTube, TikTok, Instagram, LinkedIn and X from one place.',
] as const;

export function MadeWithLanding() {
  const [signup, setSignup] = useState('/signup');
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const ref = q.get('ref');
    const via = q.get('via');
    noteRefVisit(ref, via);
    if (ref && /^[a-z0-9]{8}$/.test(ref)) setSignup(`/signup?${new URLSearchParams({ ref, via: via ?? 'link' }).toString()}`);
  }, []);
  return (
    <div className={`${tapeFontVars} min-h-dvh bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <main className="mx-auto max-w-[880px] px-5 pb-24 pt-6 sm:px-8 sm:pt-12">
        <p className="inline-flex rounded-full border-[1.5px] border-black px-3 py-1 text-[14px] font-medium">Made with Cue</p>
        <h1 className="mt-5 font-tape-display text-[40px] font-medium leading-[1.02] tracking-[-0.03em] sm:text-[64px]">
          What you just watched was recorded, cut and shared with Cue.
        </h1>
        <p className="mt-5 max-w-[56ch] text-[18px] leading-relaxed text-[#4A4E55]">Record once with your guests, and Cue turns it into clips, posts and episodes. Free to start, no card needed.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href={signup} className={BTN_PRIMARY} data-testid="landing-signup">Make your own show</Link>
          <Link href="/pricing" className={BTN_SECONDARY}>See plans</Link>
        </div>
        <ul className="mt-12 grid gap-3 sm:grid-cols-3">
          {POINTS.map((p) => (
            <li key={p} className="rounded-[20px] border-2 border-black bg-white p-5 text-[15px] leading-relaxed shadow-[0_4px_0_0_#000]">
              <span className="mb-3 grid h-7 w-7 place-items-center rounded-full bg-[#C7F000]"><Check size={15} strokeWidth={3} aria-hidden="true" /></span>
              {p}
            </li>
          ))}
        </ul>
      </main>
      <SiteFooter />
    </div>
  );
}
