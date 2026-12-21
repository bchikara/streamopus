import Link from 'next/link';
import { SiteFooterAction, SiteNavAccount } from './SiteAccount';

/** Landing nav and footer: quiet on purpose, the tape is the loud part. Signed-in visitors get "Open Cue" (SiteAccount.tsx). */

const NAV = [
  { label: 'Promises', href: '/#promises' },
  { label: 'Studio', href: '/#studio' },
  { label: 'AI', href: '/#engine' },
  { label: 'Grow', href: '/#grow' },
  { label: 'Pricing', href: '/pricing' },
] as const;

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';

/** `nameClassName` styles the word "Cue" (the app bar hides it on phones, leaving the red dot). */
export function Wordmark({ className = '', nameClassName = '' }: { className?: string; nameClassName?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-tape-display text-[22px] font-semibold tracking-[-0.03em] ${className}`}>
      <span aria-hidden className="h-[9px] w-[9px] rounded-full bg-[#FF3B1F]" />
      <span className={nameClassName}>Cue</span>
    </span>
  );
}

/**
 * Reference: Linear's and Vercel's marketing navs at tablet widths drop the section links before
 * anything wraps, keeping the logo, "Log in" and the main button on one line. The five links only
 * show from lg (1024px), where they fit with room; below that the bar matches the phone layout.
 */
export function SiteNav() {
  return (
    <header className="mx-auto flex max-w-[1440px] items-center justify-between gap-6 px-5 py-7 sm:px-8 sm:py-9 lg:px-12">
      <Link href="/" aria-label="Cue home" className={`shrink-0 rounded ${FOCUS}`}>
        <Wordmark className="!text-[24px] sm:!text-[28px]" />
      </Link>
      <nav aria-label="Main" className="hidden items-center gap-9 whitespace-nowrap text-[16px] text-[#4A4E55] lg:flex xl:gap-12">
        {NAV.map((n) => (
          <a key={n.label} href={n.href} className={`rounded transition-colors hover:text-black ${FOCUS}`}>{n.label}</a>
        ))}
      </nav>
      <SiteNavAccount />
    </header>
  );
}

const FOOTER_COLUMNS = [
  { title: 'Product', links: [{ label: 'Studio', href: '/#studio' }, { label: 'Live', href: '/#live' }, { label: 'AI', href: '/#engine' }, { label: 'Clips', href: '/#clips' }, { label: 'Grow', href: '/#grow' }, { label: 'Pricing', href: '/pricing' }, { label: 'Developers', href: '/developers' }] },
  { title: 'Company', links: [{ label: 'About', href: '/about' }, { label: 'Contact', href: '/contact' }, { label: 'Status', href: '/status' }] },
  { title: 'Legal', links: [{ label: 'Privacy', href: '/privacy' }, { label: 'Terms', href: '/terms' }, { label: 'Cookies', href: '/cookies' }, { label: 'Refunds', href: '/refunds' }, { label: 'Copyright (DMCA)', href: '/dmca' }, { label: 'Report content', href: '/report' }] },
] as const;

export function SiteFooter() {
  return (
    <footer className="border-t border-[#E3E5E8] bg-[#F6F7F8]">
      <div className="mx-auto grid max-w-[1440px] gap-12 px-5 py-24 sm:px-8 sm:py-32 lg:px-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-20">
        <div>
          <Wordmark className="!text-[28px] sm:!text-[34px]" />
          <p className="mt-5 max-w-[36ch] text-[17px] [text-wrap:balance] leading-relaxed text-[#4A4E55]">
            The recording studio that does the cutting too.
          </p>
          <SiteFooterAction />
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-10 sm:grid-cols-3">
          {FOOTER_COLUMNS.map((col) => (
            <div key={col.title}>
              <p className="text-[15px] font-semibold">{col.title}</p>
              <ul className="mt-4 space-y-3 text-[16px] text-[#4A4E55]">
                {col.links.map((l) => (
                  <li key={l.label}><Link href={l.href} className={`rounded hover:text-black ${FOCUS}`}>{l.label}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="mx-auto flex max-w-[1440px] flex-wrap justify-between gap-2 border-t border-[#E3E5E8] px-5 py-8 text-[14px] text-[#6B6F76] sm:px-8 lg:px-12">
        <span>&copy; {new Date().getFullYear()} Cue</span>
        <span>
          Demo footage from Mixkit, used under its free licence. Gameplay: SuperTux by the SuperTux Development Team,
          video by Dexxor via{' '}
          <a href="https://commons.wikimedia.org/wiki/File:SuperTux_Frosted_Fields_speedrun.webm" className={`underline underline-offset-2 hover:text-black ${FOCUS}`}>Wikimedia Commons</a>, GPLv3.
        </span>
      </div>
    </footer>
  );
}
