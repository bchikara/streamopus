'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/auth/AuthContext';
import { tapeFontVars } from './fonts';
import { Wordmark } from './SiteChrome';

/**
 * What someone who joined by link (an account-free guest) sees if they wander
 * outside the session: not the host's workspace. Riverside and Zoom do the
 * same for guests: a short page that says where you were, takes you back,
 * and offers an account of your own. Nothing here is the host's data.
 */

export const GUEST_SESSION_KEY = 'cue:guestSession';

function useLastSession(): { id: string; name: string } | null {
  const [last, setLast] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(GUEST_SESSION_KEY);
      if (raw) setLast(JSON.parse(raw) as { id: string; name: string });
    } catch { /* no link back, the rest of the page still works */ }
  }, []);
  return last;
}

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';

export function GuestHome({ name }: { name: string }) {
  const last = useLastSession();
  const { logout } = useAuth();
  const router = useRouter();
  const startOwn = async () => {
    await logout();
    router.push('/signup');
  };
  return (
    <main className={`${tapeFontVars} flex min-h-screen flex-col bg-white font-tape text-black antialiased`}>
      <header className="mx-auto w-full max-w-[1440px] px-5 py-6 sm:px-8"><Wordmark /></header>
      <section className="mx-auto flex w-full max-w-[640px] flex-1 flex-col justify-center px-5 pb-24 sm:px-8">
        <h1 className="font-tape-display text-[clamp(2.2rem,4.4vw,3.4rem)] font-medium leading-[1.02] tracking-[-0.03em] [text-wrap:balance]">
          You joined as a guest, {name}.
        </h1>
        <p className="mt-4 max-w-[46ch] text-[18px] leading-relaxed text-[#4A4E55]">
          {last ? `You were in ${last.name}. ` : ''}Your recording goes to the host, so there is nothing else to set up here.
        </p>
        <div className="mt-10 flex flex-wrap gap-3">
          {last && (
            <Link href={`/studio/${last.id}`} className={`rounded-full border-2 border-black bg-[#C7F000] px-6 py-3 text-[16px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] ${FOCUS}`}>
              Back to the studio
            </Link>
          )}
          <button type="button" onClick={startOwn} className={`rounded-full border-[1.5px] border-black bg-white px-6 py-3 text-[16px] font-medium text-black hover:bg-black hover:text-white ${FOCUS}`}>
            Make your own Cue account
          </button>
        </div>
      </section>
    </main>
  );
}
