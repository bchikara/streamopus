'use client';

import Link from 'next/link';
import { tapeFontVars } from './fonts';
import { AuthIllustration } from './AuthIllustration';
import { FirstShowArt, LetterArt, LockKeyArt, NewPasswordArt, VerifiedArt } from './auth-art';
import { Wordmark } from './SiteChrome';

/**
 * Account pages, Riverside / Descript / Loom pattern: a full-height brand
 * panel on one side (the Cue story as one illustration, on lime) and a clean
 * form on white on the other. One heading, no box around the form, and the
 * other account action only once, under the form. On phones the panel is
 * dropped and the form stands alone under the logo.
 */

export const authInput =
  'w-full rounded-[12px] border-[1.5px] border-[#878C93] bg-white px-4 py-3 text-[16px] text-black placeholder:text-[#6B6F76] transition-colors hover:border-black focus:border-black focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
export const authInputError = '!border-[#FF3B1F]';
export const authLabel = 'mb-2 block text-[15px] font-medium text-black';
export const authPrimaryBtn =
  'w-full rounded-full border-2 border-black bg-[#C7F000] px-5 py-3.5 text-center text-[16px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
export const authLink = 'font-medium text-black underline decoration-[#C7F000] decoration-2 underline-offset-4 hover:decoration-black';

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';

export function CueLogo() {
  return (
    <Link href="/" aria-label="Cue home" className={`rounded ${FOCUS}`}>
      <Wordmark className="!text-[26px]" />
    </Link>
  );
}

/** Which drawing the side panel shows, and the line of copy under it. */
export type AuthArt = 'story' | 'firstShow' | 'key' | 'password' | 'letter' | 'verified';
export interface AuthVisual { line: string; note?: string; art?: AuthArt }

const ART: Record<AuthArt, () => React.JSX.Element> = {
  story: AuthIllustration,
  firstShow: FirstShowArt,
  key: LockKeyArt,
  password: NewPasswordArt,
  letter: LetterArt,
  verified: VerifiedArt,
};

export function AuthShell({ children, visual, aside }: { children: React.ReactNode; visual?: AuthVisual; aside?: React.ReactNode; maxWidth?: string }) {
  const panel = visual ?? DEFAULT_VISUAL;
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]`}>
      <IllustrationPanel visual={panel} />
      <div className="flex min-h-screen flex-col">
        <header className="px-6 py-6 sm:px-10 lg:hidden">
          <CueLogo />
        </header>
        <main className="flex flex-1 items-center justify-center px-6 py-10 sm:px-10 lg:py-16">
          <div className="w-full max-w-[420px]">
            {children}
            {aside && <div className="mt-12 lg:hidden">{aside}</div>}
          </div>
        </main>
      </div>
    </div>
  );
}

const DEFAULT_VISUAL: AuthVisual = { line: 'Record one conversation. Leave with a week of posts.' };

function IllustrationPanel({ visual }: { visual: AuthVisual }) {
  const Art = ART[visual.art ?? 'story'];
  return (
    <aside className="sticky top-0 hidden h-screen flex-col overflow-hidden bg-[#C7F000] px-10 py-8 lg:flex">
      <CueLogo />
      <div className="flex flex-1 items-center justify-center py-6">
        <div className="w-full max-w-[520px]"><Art /></div>
      </div>
      <div>
        {visual.note && <p className="mb-3 text-[16px] font-medium">{visual.note}</p>}
        <p className="max-w-[20ch] font-tape-display text-[clamp(2rem,3vw,3rem)] font-medium leading-[1.02] tracking-[-0.03em] [text-wrap:balance]">{visual.line}</p>
      </div>
    </aside>
  );
}
